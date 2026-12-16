# Android POS printing

Both apps require Android 7.0 (API 24) or later. For direct printing, the terminal must provide the SUNMI internal printer service (`woyou.aidlservice.jiuiv5`). A similar casing does not establish compatibility. Other vendors can use the system dialog if they provide an enabled Android print service. A proprietary SDK may be needed otherwise.

## Setup

1. Load the paper and close the cover. In Owner, open **Products → Discounts & receipts**. Choose the actual roll width (usually 58 mm for a handheld terminal). Use **Test printer on this device** to check the owner's device.
2. Enable **Print after checkout** if desired, save, and let Cashier sync. Width and automatic printing are store settings. Each checkout device keeps its own printer choice per store and branch.
3. In Cashier open **Sales → printer icon** or use the gear on a receipt. New configurations prefer the detected built-in printer. Choose **Built-in SUNMI**, **System dialog**, or **Network printer** (local ESC/POS over TCP 9100). Tap **Test print** and then **Save**. A test does not create a sale.
4. For a past receipt, open the sale and tap **Print**. In Owner, open **Reports**, pick the branch and period, then tap the printer icon. The report is a summary of synced data.

## Device acceptance checks

- Verify both test slips are readable and unclipped. Test with Wi-Fi off for direct printing.
- In a test store, check that one approved checkout produces one slip with the expected items, discounts, tax, payment and change. Confirm a manual reprint leaves stock and sales unchanged.
- With the cover open or the paper removed, check the error, reload paper and inspect what already printed before reprinting. Never repeat checkout to replace a missing receipt.
- Compare the printed report with the same branch and dates on screen. Check that the chosen printer remains selected after restarting Cashier.

The shared Android source directory is referenced by both Gradle app modules. Build Android from a full repository checkout. Web builds do not need this directory.
