const { getPlan, hasFeature, minimumTierFor } = require('../config/plans');

function upgradeError(res, { feature, message, tier }) {
  const requiredTier = feature ? minimumTierFor(feature) : null;
  return res.status(402).json({
    error: message,
    feature: feature || null,
    currentTier: tier,
    requiredTier,
    upgradeRequired: true,
  });
}

/**
 * Blocks the request unless the store's plan includes `featureKey`.
 * Must run after `authenticate`.
 */
const requireFeature = (featureKey) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const tier = req.user.subscription_tier;
  if (hasFeature(tier, featureKey)) return next();

  const requiredTier = minimumTierFor(featureKey);
  const requiredName = requiredTier ? getPlan(requiredTier).name : 'a paid';
  return upgradeError(res, {
    feature: featureKey,
    tier,
    message: `This feature is not included in the ${getPlan(tier).name} plan. Upgrade to ${requiredName} to use it.`,
  });
};

module.exports = { requireFeature, upgradeError };
