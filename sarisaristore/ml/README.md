# Training the product detector (Restock by photo, on the phone)

> **Status: on.** Restock by photo and Scan product are on by default (Pro and Enterprise plans). To hide them, build the cashier app with `--dart-define=PHOTO_RESTOCK=false` and set `PHOTO_RESTOCK_ENABLED=false` on the backend. Without a trained model in the app, both use cloud recognition, which needs an AI key on the server.

The cashier app can count delivered products from a photo **on the phone**: no internet, no API key, no cost per photo. It does this with a small object-detection model (YOLO) that you train on photos of your own products. This guide covers everything from taking photos to putting the trained model in the app.

Everything here is free: a phone camera, a free labeling tool, and Google Colab's free GPU.

## How it works in the app

1. On the **Stock** screen, the cashier taps the camera button and photographs the delivered products.
2. The model draws a box around every product it recognizes. Each box is one unit, so two cans of Ligo Sardines are two boxes and the count is **+2**.
3. The app shows the products it found with current stock → new stock. The cashier fixes any count and taps **Add to stock**.

If no trained model is in the app, it uses cloud recognition (which needs an API key). Once you add your model, the review screen says **"Counted on this phone"**. When the model finds none of its products in a photo, the app asks cloud recognition instead if the phone is online; offline, nothing is added.

The same model also powers **Scan product** on the **Add product** screen:

1. The cashier taps **Take photo** and photographs one product.
2. If it is a trained product the store doesn't sell yet, the name (its label) and the number of units are filled in. The cashier picks the category and enters the prices.
3. If the store already sells it, the app offers to add the counted units to that product's stock instead.

The card then says **"Read on this phone by your trained model: no internet needed, no scan used."** The model can't read a category, barcode or description; only cloud recognition fills those in.

## Quick demo: train from web photos

To try the whole flow without taking photos, open [`train_from_web_photos.ipynb`](https://colab.research.google.com/github/dirkiee20/sarisarithesis/blob/main/sarisaristore/ml/train_from_web_photos.ipynb) in Colab, choose a T4 GPU and run all. It searches the web for photos of each product in `PRODUCTS` (set up for `Plastic Cup`, `Mega Sardines in Tomato Sauce 155g`, `Coca-Cola Mismo 290ml`, `Nature's Spring Water 350ml`, `Nature's Spring Water 500ml` and `Nature's Spring Water 1L`, plus Wilkins, Absolute and Summit water so they aren't taken for Nature's Spring), labels them automatically, trains, and downloads `sarisari_model.zip` (step 6 below). Name the products in the app exactly the same. Web photos show the product in general, not your stock on your counter, so the steps below with your own photos give better results. Say in your thesis where the training photos came from.

## Step 1: Choose the products

Start with **15 to 25** fast-moving products for your demo, not the whole store. Every product you include needs its own photos, and the model only recognizes products it was trained on.

Write each product's name **exactly as it appears in the app's product list** (for example `Ligo Sardines 155g`). You will use these names as labels, which is how the app links a detection to a product. The app matches a label to a product when it:

- equals the product's **barcode**, or
- equals the product's **name**, ignoring capital letters and punctuation, or
- is part of exactly **one** product name (`Ligo Sardines` matches `Ligo Sardines 155g`, but `Coca-Cola` is ignored if you sell two Coca-Cola products).

Labels that match no product appear under "Not in your products" instead of being added.

## Step 2: Take the photos

Aim for **40 to 80 labeled items per product**. One photo can contain several products and several units of each, which is also how real restock photos look.

- Photograph products the way the cashier will: on the counter, in a delivery box, on the shelf.
- Vary everything: angle, distance, lighting (daylight, fluorescent, dim), background, and how many units are in the photo (1, 2, 5, 10).
- Include products that are partly hidden, stacked, or side by side with look-alikes (Ligo vs 555 sardines, different sizes of the same brand). These are the cases the model needs to learn.
- Add 10 to 20 photos with **none** of your products (an empty counter, other items). They teach the model what not to count.
- Use the phone's normal camera. There's no need to crop or resize.

## Step 3: Label the photos

### Faster: let the notebook draw the boxes

`ml/auto_label_photos.ipynb` labels the photos for you when each photo shows only one product:

1. Make one folder per product, named exactly like the product in the app (`Ligo Sardines 155g`), and put that product's photos in it. Add a `_none` folder for photos without your products.
2. Zip the folders into `photos.zip`.
3. Open the notebook in Colab: [colab.research.google.com/github/dirkiee20/sarisarithesis/blob/main/sarisaristore/ml/auto_label_photos.ipynb](https://colab.research.google.com/github/dirkiee20/sarisarithesis/blob/main/sarisaristore/ml/auto_label_photos.ipynb). Choose **Runtime → Change runtime type → T4 GPU**, then **Runtime → Run all**, and upload `photos.zip`.
4. It finds every can, pack or bottle in each photo with a detector that understands words (YOLOE), gives each box the folder's product name, and shows previews. **Check them:** every unit needs exactly one box. If a product is often missed, describe it in `DESCRIBE` (for example `"yellow instant noodle pouch"`) and run it again. Retake or hand-label photos that are still wrong.

   **Look-alikes in another color** (for example Mega Sardines green, not spicy, and red, spicy): set `COLOR` for the product (`{"Mega Sardines in Tomato Sauce 155g": "green"}`). Boxes whose packaging is mainly another color are left unlabeled, so the model learns the red can is not this product. Train the red can as its own product if you sell it.

   **Hands, people and drawings** are never labeled: the notebook also looks for the words in `IGNORE` and leaves those boxes out. Add look-alikes per product in `PRODUCT_IGNORE` (for example `{"Plastic Cup": ["plastic bottle", "glass"]}`).
5. It downloads `dataset.zip`, which you upload in step 4.

Photos that show several different products together still need labeling by hand, as below.

### By hand

Draw a tight box around **every** unit of every product, including partly hidden ones, and give it the product's label. A missed can teaches the model to miss cans.

**Label Studio** (free, runs on your computer, photos stay private):

```bash
pip install label-studio
```

```bash
label-studio start
```

1. Create a project and import your photos.
2. For the labeling setup, choose **Object Detection with Bounding Boxes**, and replace the example labels with your product names from step 1.
3. Label every photo.
4. Export in **YOLO** format. You get a zip with `images/`, `labels/` and `classes.txt`.

**CVAT** (app.cvat.ai, export as "YOLO 1.1") and **Roboflow** (export as "YOLOv8/YOLO11") also work. The notebook accepts their zips too.

## Step 4: Train in Google Colab

1. Open [colab.research.google.com](https://colab.research.google.com) and choose **File → Upload notebook**. Pick `ml/train_product_detector.ipynb` from this repository.
2. **Runtime → Change runtime type → T4 GPU.**
3. **Runtime → Run all.** Upload your dataset zip when asked. The notebook also asks to connect Google Drive, so your results survive a disconnect.

The notebook then:

- checks your labels and lists how many items each product has (products with fewer than 40 are flagged),
- splits the photos into training (70%), validation (15%) and test (15%) sets,
- trains the model (about 20 to 60 minutes),
- measures accuracy on the test photos, which it never saw during training,
- exports the two files the app needs and downloads them as `sarisari_model.zip`.

## Step 5: Check the results

The notebook prints two kinds of results:

| Result | What it means | Aim for |
|---|---|---|
| mAP50, precision, recall (step 7) | How well the model finds and names products | mAP50 of 0.90 or more |
| Counting accuracy (step 8) | How often the model gets the exact count per product, which is what matters for restocking | 90% or more exact counts |

If a product scores low, add more photos of it, especially in the situations where it failed (see `counting_results.csv`), then run the notebook again. Raising `EPOCHS` helps if accuracy was still improving when training stopped.

## Step 6: Put the model in the app

1. Unzip `sarisari_model.zip`. It contains `product_detector.tflite` and `product_labels.txt`.
2. Copy both files directly into `sarisaristore/assets/`, not into `assets/images/`. Keep both file names exactly as they are.
3. Rebuild the app:

```bash
flutter build apk --release
```

4. On the phone: **Stock → camera button → photograph some products.** The review screen should say "Counted on this phone". Try it with the internet off.

`product_labels.txt` must stay paired with the model it was exported with. If they don't match, the app shows an error instead of wrong counts.

### The owner app too

The owner app's **Products → Add product → Scan product** uses the same model.

1. Copy the same two files into `sarisari-owner-app/assets/` (again not into `assets/images/`).
2. Rebuild the owner app (`flutter build apk --release`).
3. Scan a trained product. The form says "Read by your trained product model on this phone; no photo scan was used."

If the model finds none of its trained products in the photo, the owner app asks the server to read the label instead, when the server has photo scanning set up. The web version of the owner app can't run the model, so it always uses the server.

## Adding products later

Photograph and label the new product (step 2 and step 3), add those photos to your dataset, and run the notebook again. Retrain on the **whole** dataset, not only the new photos, so the model doesn't forget the old products.

## Troubleshooting

- **Export fails with `duplicate registrations ...`:** a package update changed PyTorch mid-session. Click *Runtime → Restart session* and run the export cell (step 9) again. Your trained weights are already saved in Google Drive.
- **"No classes.txt or data.yaml" in step 5:** export from your labeling tool in YOLO format.
- **"Bad label lines" in step 5:** the zip has labels that aren't YOLO boxes (for example, polygons). Use bounding boxes.
- **The app says the model output does not match the labels:** you copied a `product_labels.txt` from a different training run. Copy both files from the same `sarisari_model.zip`.
- **A product is counted but never matched in the app:** its label doesn't match the product's name or barcode (see step 1). Rename the product in the app, or relabel and retrain.

## For the thesis

- **Dataset:** number of products, photos and labeled items per product (printed in step 5 of the notebook).
- **Training:** base model (`yolo11n`), epochs, image size. The training curves are in `train/results.png`.
- **Results:** precision, recall, mAP50 and mAP50-95 on the test set, the confusion matrix (`test/confusion_matrix.png`) and counting accuracy (`counting_results.csv`).
- **Limitations:** the model only knows the trained products; heavily stacked or hidden items can be miscounted, which is why the cashier confirms counts before stock changes.
- **License:** Ultralytics YOLO is licensed under AGPL-3.0. That's fine for academic work. Selling the app commercially would need an Ultralytics Enterprise license or a differently licensed model.
