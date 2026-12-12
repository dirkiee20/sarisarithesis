const Anthropic = require('@anthropic-ai/sdk');
const { z } = require('zod');
const { betaZodOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/zod');

/**
 * Photo restock: identifies the products in a photo and counts the units of
 * each, matched against the store's own product catalog.
 *
 * Two AI services can do the counting; RECOGNITION_PROVIDER picks one:
 *   claude  - Anthropic's Claude (ANTHROPIC_API_KEY)
 *   openai  - OpenAI's ChatGPT models (OPENAI_API_KEY)
 * Left empty, it uses whichever key is set (Claude if both are).
 *
 * The photo and catalog are sent to that service for this one request and
 * are not stored by the backend.
 */

const MODEL = process.env.RECOGNITION_MODEL || 'claude-opus-5-5';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-6.2-sol';
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const EFFORT = process.env.RECOGNITION_EFFORT || 'medium';
const MAX_CATALOG_ITEMS = 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const RecognitionSchema = z.object({
  items: z.array(
    z.object({
      catalog_ref: z
        .string()
        .nullable()
        .describe('The ref of the matching catalog product, or null if no catalog product matches.'),
      label: z
        .string()
        .describe('What the product is, as seen on the packaging: brand, variant and size.'),
      quantity: z
        .number()
        .int()
        .describe('Number of individual units of this product visible in the photo.'),
      confidence: z.enum(['high', 'medium', 'low']),
      note: z
        .string()
        .nullable()
        .describe('Short note when the count or match is uncertain, otherwise null.'),
    })
  ),
  photo_issue: z
    .string()
    .nullable()
    .describe('If the photo is too blurry, dark or cropped to count reliably, say so briefly; otherwise null.'),
});

const SYSTEM_PROMPT = `You help a Philippine sari-sari store restock its inventory from a photo.

The cashier photographs products they just received. Identify every product in the photo and count how many individual units of each one are visible, the way they would be added to stock. Two cans of sardines are 2 units. A sealed box or shrink-wrapped pack whose individual items cannot be seen counts as 1 unit of that pack, and say so in the note.

Match each product to the store's catalog by brand, variant and size. Only use a catalog_ref when you are confident it is the same product; if the size or variant differs, or the product is not in the catalog, set catalog_ref to null and describe it in label. Never invent a catalog_ref that is not in the list.

Return one entry per distinct product; do not split the same product across entries. Count only units you can actually see; if items overlap or are partly hidden, give your best count and lower the confidence.`;

let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

function claudeConfigured() {
  return Boolean(
    process.env.ANTHROPIC_API_KEY ||
      process.env.ANTHROPIC_AUTH_TOKEN ||
      process.env.ANTHROPIC_BASE_URL
  );
}

/** 'claude' or 'openai', from RECOGNITION_PROVIDER or the key that is set. */
function provider() {
  const chosen = String(process.env.RECOGNITION_PROVIDER || '').trim().toLowerCase();
  if (['openai', 'chatgpt', 'gpt'].includes(chosen)) return 'openai';
  if (['claude', 'anthropic'].includes(chosen)) return 'claude';
  if (!claudeConfigured() && process.env.OPENAI_API_KEY) return 'openai';
  return 'claude';
}

function isConfigured() {
  return provider() === 'openai' ? Boolean(process.env.OPENAI_API_KEY) : claudeConfigured();
}

function providerLabel() {
  return provider() === 'openai' ? `ChatGPT (${OPENAI_MODEL})` : `Claude (${MODEL})`;
}

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

function cleanBase64(image) {
  const value = String(image || '');
  const match = value.match(/^data:(image\/[a-z+]+);base64,(.*)$/s);
  return match
    ? { data: match[2].replace(/\s/g, ''), mediaType: match[1] }
    : { data: value.replace(/\s/g, ''), mediaType: null };
}

function validateImage(body) {
  const { data, mediaType: dataUrlType } = cleanBase64(body.image);
  const mediaType = body.mediaType || dataUrlType || 'image/jpeg';
  if (!data) throw httpError(400, 'A photo is required.');
  if (!ALLOWED_MEDIA_TYPES.has(mediaType)) {
    throw httpError(400, 'Photo must be a JPEG, PNG or WebP image.');
  }
  if (!/^[A-Za-z0-9+/]+=*$/.test(data)) {
    throw httpError(400, 'Photo must be base64-encoded.');
  }
  if (Math.floor((data.length * 3) / 4) > MAX_IMAGE_BYTES) {
    throw httpError(413, 'Photo is too large. Please retake it at a lower resolution.');
  }
  return { data, mediaType };
}

function cleanCatalog(list) {
  const catalog = [];
  const seen = new Set();
  for (const entry of list) {
    const ref = String(entry?.ref ?? '').trim().slice(0, 64);
    const name = String(entry?.name ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, 160);
    if (!ref || !name || seen.has(ref)) continue;
    seen.add(ref);
    catalog.push({
      ref,
      name,
      category: String(entry?.category ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, 80),
    });
  }
  return catalog;
}

function validateRequest(body) {
  const { data, mediaType } = validateImage(body);

  if (!Array.isArray(body.catalog)) {
    throw httpError(400, 'catalog must be a list of the store products.');
  }
  if (body.catalog.length > MAX_CATALOG_ITEMS) {
    throw httpError(400, `catalog cannot have more than ${MAX_CATALOG_ITEMS} products.`);
  }

  return { data, mediaType, catalog: cleanCatalog(body.catalog) };
}

function buildCatalogText(catalog) {
  if (catalog.length === 0) {
    return 'The store catalog is empty, so set catalog_ref to null for every product.';
  }
  const lines = catalog.map((p) => `${p.ref} | ${p.name}${p.category ? ` | ${p.category}` : ''}`);
  return `Store catalog (ref | product name | category):\n${lines.join('\n')}`;
}

/**
 * Merges duplicate entries and drops refs the model was not given, so the app
 * only ever receives products that exist in its catalog.
 */
function normalizeResult(parsed, catalog) {
  const byRef = new Map(catalog.map((p) => [p.ref, p]));
  const matched = new Map();
  const unmatched = [];
  const confidenceRank = { low: 0, medium: 1, high: 2 };

  for (const item of parsed.items || []) {
    const quantity = Math.min(Math.max(Math.trunc(Number(item.quantity) || 0), 0), 999);
    if (quantity === 0) continue;
    const product = item.catalog_ref ? byRef.get(item.catalog_ref) : null;

    if (!product) {
      unmatched.push({
        label: item.label,
        quantity,
        confidence: item.confidence,
        note: item.note || null,
      });
      continue;
    }

    const existing = matched.get(product.ref);
    if (existing) {
      existing.quantity = Math.min(existing.quantity + quantity, 999);
      if (confidenceRank[item.confidence] < confidenceRank[existing.confidence]) {
        existing.confidence = item.confidence;
      }
      if (item.note) existing.note = [existing.note, item.note].filter(Boolean).join(' ');
    } else {
      matched.set(product.ref, {
        ref: product.ref,
        productName: product.name,
        label: item.label,
        quantity,
        confidence: item.confidence,
        note: item.note || null,
      });
    }
  }

  return {
    items: [...matched.values()],
    unmatched,
    photoIssue: parsed.photo_issue || null,
  };
}

function notConfiguredError() {
  const key = provider() === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
  return httpError(
    503,
    `Photo scanning is not set up on the server yet. Ask the administrator to add an ${key}.`
  );
}

/**
 * Sends one photo plus instructions to the configured AI service and returns
 * the answer parsed against `zodSchema` (Claude) / `jsonSchema` (OpenAI).
 */
async function askAboutPhoto({ data, mediaType, system, text, zodSchema, jsonSchema, schemaName }) {
  if (provider() === 'openai') {
    return askOpenAI({ data, mediaType, system, text, zodSchema, jsonSchema, schemaName });
  }

  let response;
  try {
    response = await getClient().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: EFFORT,
        format: betaZodOutputFormat(zodSchema),
      },
      system,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mediaType, data },
            },
            { type: 'text', text },
          ],
        },
      ],
    });
  } catch (err) {
    if (err instanceof Anthropic.BadRequestError) {
      console.error('Photo scan request rejected:', err.message);
      throw httpError(400, 'The photo could not be processed. Please retake it and try again.');
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('Photo scan API key rejected:', err.message);
      throw httpError(503, 'Photo scanning is not configured correctly on the server.');
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw httpError(503, 'Photo scanning is busy right now. Please try again in a minute.');
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`Photo scan API error ${err.status}:`, err.message);
      throw httpError(502, 'Photo scanning is temporarily unavailable. Please try again.');
    }
    throw err;
  }

  if (response.stop_reason === 'refusal') {
    throw httpError(422, 'This photo could not be analyzed. Please photograph only the products.');
  }
  if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
    throw httpError(502, 'Could not read the products in this photo. Please try again.');
  }
  return { parsed: response.parsed_output, model: response.model };
}

async function askOpenAI({ data, mediaType, system, text, zodSchema, jsonSchema, schemaName }) {
  let res;
  try {
    res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        max_completion_tokens: 16000,
        response_format: {
          type: 'json_schema',
          json_schema: { name: schemaName, strict: true, schema: jsonSchema },
        },
        messages: [
          { role: 'system', content: system },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${mediaType};base64,${data}`, detail: 'high' } },
              { type: 'text', text },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    console.error('Photo scan could not reach OpenAI:', err.message);
    throw httpError(502, 'Photo scanning is temporarily unavailable. Please try again.');
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const code = payload?.error?.code;
    const message = payload?.error?.message || res.statusText;
    if (res.status === 401 || res.status === 403) {
      console.error('Photo scan OpenAI key rejected:', message);
      throw httpError(503, 'Photo scanning is not configured correctly on the server.');
    }
    if (res.status === 429 && code === 'insufficient_quota') {
      console.error('Photo scan OpenAI account is out of credit:', message);
      throw httpError(503, 'Photo scanning is unavailable: the store\'s AI account has run out of credit.');
    }
    if (res.status === 429) {
      throw httpError(503, 'Photo scanning is busy right now. Please try again in a minute.');
    }
    if (res.status === 400 || res.status === 404) {
      console.error(`Photo scan request rejected by OpenAI (${res.status}):`, message);
      throw httpError(400, 'The photo could not be processed. Please retake it and try again.');
    }
    console.error(`Photo scan OpenAI error ${res.status}:`, message);
    throw httpError(502, 'Photo scanning is temporarily unavailable. Please try again.');
  }

  const choice = payload?.choices?.[0];
  if (choice?.message?.refusal) {
    throw httpError(422, 'This photo could not be analyzed. Please photograph only the products.');
  }
  if (choice?.finish_reason === 'length') {
    throw httpError(502, 'Could not read the products in this photo. Please try again.');
  }

  let parsed;
  try {
    parsed = zodSchema.parse(JSON.parse(choice?.message?.content || ''));
  } catch (err) {
    console.error('Photo scan got an unreadable answer from OpenAI:', err.message);
    throw httpError(502, 'Could not read the products in this photo. Please try again.');
  }
  return { parsed, model: payload.model || OPENAI_MODEL };
}

// ── Restock by photo: count known products ─────────────────────────────────

async function recognizeStockPhoto(body) {
  if (!isConfigured()) throw notConfiguredError();
  const { data, mediaType, catalog } = validateRequest(body);
  const { parsed, model } = await askAboutPhoto({
    data,
    mediaType,
    system: SYSTEM_PROMPT,
    text: `${buildCatalogText(catalog)}\n\nIdentify and count the products in this photo.`,
    zodSchema: RecognitionSchema,
    jsonSchema: OPENAI_SCHEMA,
    schemaName: 'stock_photo_count',
  });
  return { ...normalizeResult(parsed, catalog), model };
}

const OPENAI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'photo_issue'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['catalog_ref', 'label', 'quantity', 'confidence', 'note'],
        properties: {
          catalog_ref: {
            type: ['string', 'null'],
            description: 'The ref of the matching catalog product, or null if no catalog product matches.',
          },
          label: {
            type: 'string',
            description: 'What the product is, as seen on the packaging: brand, variant and size.',
          },
          quantity: {
            type: 'integer',
            description: 'Number of individual units of this product visible in the photo.',
          },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          note: {
            type: ['string', 'null'],
            description: 'Short note when the count or match is uncertain, otherwise null.',
          },
        },
      },
    },
    photo_issue: {
      type: ['string', 'null'],
      description: 'If the photo is too blurry, dark or cropped to count reliably, say so briefly; otherwise null.',
    },
  },
};

// ── Add product by photo: identify one new product ─────────────────────────

const ProductScanSchema = z.object({
  name: z
    .string()
    .describe('Product name the way the store would list it: brand, variant and size, e.g. "Lucky Me Pancit Canton Chilimansi 60g". Empty string if no product is visible.'),
  brand: z.string().nullable().describe('Brand printed on the packaging, or null.'),
  size: z.string().nullable().describe('Net weight, volume or pack size printed on the packaging, e.g. "60g", "1L", "10 sachets", or null.'),
  category: z.string().describe('One category from the store list that fits best; empty string if none fits.'),
  description: z.string().nullable().describe('One short sentence describing the product, or null.'),
  barcode: z.string().nullable().describe('The barcode number only if its digits are clearly readable in the photo, otherwise null.'),
  quantity: z.number().int().describe('Number of individual units of this product visible in the photo.'),
  existing_ref: z.string().nullable().describe('The ref of a catalog product that is the same product (same variant and size), otherwise null.'),
  srp: z
    .number()
    .nullable()
    .describe('The suggested retail price (SRP) in pesos, only if it is clearly printed on the packaging; otherwise null. Never estimate a price.'),
  confidence: z.enum(['high', 'medium', 'low']),
  photo_issue: z.string().nullable().describe('If no product is visible, or the photo is too blurry, dark or cropped to read the packaging, say so briefly; otherwise null.'),
});

const PRODUCT_SCAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'brand', 'size', 'category', 'description', 'barcode', 'quantity', 'existing_ref', 'srp', 'confidence', 'photo_issue'],
  properties: {
    name: { type: 'string', description: ProductScanSchema.shape.name.description },
    brand: { type: ['string', 'null'], description: 'Brand printed on the packaging, or null.' },
    size: { type: ['string', 'null'], description: 'Net weight, volume or pack size printed on the packaging, or null.' },
    category: { type: 'string', description: 'One category from the store list that fits best; empty string if none fits.' },
    description: { type: ['string', 'null'], description: 'One short sentence describing the product, or null.' },
    barcode: { type: ['string', 'null'], description: 'The barcode number only if its digits are clearly readable in the photo, otherwise null.' },
    quantity: { type: 'integer', description: 'Number of individual units of this product visible in the photo.' },
    existing_ref: { type: ['string', 'null'], description: 'The ref of a catalog product that is the same product (same variant and size), otherwise null.' },
    srp: { type: ['number', 'null'], description: ProductScanSchema.shape.srp.description },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    photo_issue: { type: ['string', 'null'], description: 'If no product is visible, or the photo is too blurry, dark or cropped to read the packaging, say so briefly; otherwise null.' },
  },
};

const PRODUCT_SCAN_PROMPT = `You help a Philippine sari-sari store add a new product to its inventory from a photo.

The photo shows one product the store wants to start selling, possibly several units of it. Read the packaging and fill in the product details: the name as the store would list it (brand, variant and size), the brand, the size, the best-fitting category from the store's list, and one short description. Read the barcode number only if every digit is clearly legible; never guess digits. Count how many individual units of the product are visible; a sealed box or pack whose items cannot be seen counts as 1.

If several different products are in the photo, describe the most prominent one and mention in photo_issue that the photo has more than one product. If the product is already in the store's catalog (same brand, variant and size), set existing_ref to its ref. Never invent a ref that is not in the list.

Prices: set srp only when a suggested retail price is clearly printed on the packaging by the maker, for example "SRP P15.00", "SRP: ₱15" or "Suggested retail price 15.00". Give that amount in pesos as a number, for one unit as packaged. If no SRP is printed, or you cannot read every digit, set srp to null. Never estimate, calculate or guess a price, and ignore price stickers or tags added by a seller.

Write the name and description in English or the wording printed on the pack.`;

const MAX_CATEGORIES = 100;
const MAX_SRP = 100000;

function validateProductScanRequest(body) {
  const { data, mediaType } = validateImage(body);
  const categories = [];
  const seen = new Set();
  for (const value of Array.isArray(body.categories) ? body.categories.slice(0, MAX_CATEGORIES) : []) {
    const name = String(value ?? '').replace(/[\r\n|]+/g, ' ').trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    categories.push(name);
  }
  const catalog = Array.isArray(body.catalog) ? cleanCatalog(body.catalog.slice(0, MAX_CATALOG_ITEMS)) : [];
  return { data, mediaType, categories, catalog };
}

function trimOrNull(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return text || null;
}

/** Keeps the answer inside the store's categories and catalog. */
function normalizeProductScan(parsed, { categories, catalog }) {
  const categoryText = String(parsed.category || '').trim().toLowerCase();
  const category = categories.find((c) => c.toLowerCase() === categoryText) || null;
  const existing = parsed.existing_ref ? catalog.find((p) => p.ref === parsed.existing_ref) : null;
  const barcode = String(parsed.barcode || '').replace(/\D/g, '');
  const name = trimOrNull(parsed.name, 160);
  const srp = Number(parsed.srp);

  return {
    product: name
      ? {
          name,
          brand: trimOrNull(parsed.brand, 80),
          size: trimOrNull(parsed.size, 40),
          category,
          suggestedCategory: category ? null : trimOrNull(parsed.category, 80),
          description: trimOrNull(parsed.description, 300),
          barcode: barcode.length >= 8 && barcode.length <= 14 ? barcode : null,
          quantity: Math.min(Math.max(Math.trunc(Number(parsed.quantity) || 0), 0), 999),
          // Only a price printed on the pack; the scan never suggests one.
          srp: parsed.srp != null && Number.isFinite(srp) && srp > 0 && srp <= MAX_SRP
            ? Math.round(srp * 100) / 100
            : null,
          confidence: parsed.confidence,
        }
      : null,
    existing: existing ? { ref: existing.ref, name: existing.name } : null,
    photoIssue: trimOrNull(parsed.photo_issue, 300) || (name ? null : 'No product could be recognized in this photo.'),
  };
}

async function identifyProductPhoto(body) {
  if (!isConfigured()) throw notConfiguredError();
  const request = validateProductScanRequest(body || {});
  const categoryText = request.categories.length
    ? `Store categories (pick exactly one):\n${request.categories.join('\n')}`
    : 'The store has no category list; suggest a short general category.';
  const { parsed, model } = await askAboutPhoto({
    data: request.data,
    mediaType: request.mediaType,
    system: PRODUCT_SCAN_PROMPT,
    text: `${categoryText}\n\n${buildCatalogText(request.catalog)}\n\nFill in the details of the product in this photo.`,
    zodSchema: ProductScanSchema,
    jsonSchema: PRODUCT_SCAN_JSON_SCHEMA,
    schemaName: 'new_product_scan',
  });
  return { ...normalizeProductScan(parsed, request), model };
}

module.exports = {
  recognizeStockPhoto,
  identifyProductPhoto,
  normalizeProductScan,
  isConfigured,
  provider,
  providerLabel,
  normalizeResult,
  validateRequest,
};
