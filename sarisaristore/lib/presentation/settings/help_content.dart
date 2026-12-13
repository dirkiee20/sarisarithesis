import 'package:flutter/material.dart';

/// One question in the Help Center.
class HelpArticle {
  const HelpArticle(this.question, this.answer);
  final String question;
  final String answer;

  bool matches(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    final text = '$question $answer'.toLowerCase();
    return q.split(RegExp(r'\s+')).every(text.contains);
  }
}

class HelpTopic {
  const HelpTopic(this.title, this.icon, this.articles);
  final String title;
  final IconData icon;
  final List<HelpArticle> articles;
}

/// How-to answers for what this app really does. Keep them in step with the
/// screens they describe.
const List<HelpTopic> helpTopics = [
  HelpTopic('Selling', Icons.point_of_sale_outlined, [
    HelpArticle(
      'How do I sell something?',
      'On the Products tab, tap a product to see its details and choose how many, '
          'or tap its + button to add one to the cart. You can also swipe a product '
          'right to add one and left to take one off. Then tap Checkout, pick Cash, '
          'GCash or Credit (utang), enter the amount received and tap Complete Purchase.',
    ),
    HelpArticle(
      'How do I scan a barcode?',
      'Tap the barcode button next to the search box on the Products tab and point '
          'the camera at the code. The product is added to the cart. If no product has '
          'that barcode, add it as a new product first.',
    ),
    HelpArticle(
      'Where is the receipt?',
      'The receipt opens right after each sale. Tap Print to print it or Share to '
          'send it as a file. Older receipts are in Account > Sales and receipts.',
    ),
  ]),
  HelpTopic('Products and stock', Icons.inventory_2_outlined, [
    HelpArticle(
      'How do I add a product?',
      'On the Products tab, tap Add a new product. Enter the name, category, cost and '
          'selling price, the stock you have, and a barcode if it has one.',
    ),
    HelpArticle(
      'How do I update stock after a delivery?',
      'Open the Stock tab and tap the product. In Update Stock you can add to the '
          'current stock, subtract from it or set it to an exact count, with a reason.',
    ),
    HelpArticle(
      'Can I restock from a photo?',
      'Yes. On the Stock tab, tap the camera button (Restock by photo) and take a '
          'photo of the items. Check the counts the app finds before you save them. If '
          'the photo does not work, choose Add stock manually instead.',
    ),
    HelpArticle(
      'What counts as low stock?',
      'A product with 10 items or fewer is marked Low Stock, and one with none is Out '
          'of Stock. Use the Low Stock filter on the Stock tab to see them. You can get '
          'an alert after a sale in Account > Notifications.',
    ),
  ]),
  HelpTopic('Utang (credit)', Icons.menu_book_outlined, [
    HelpArticle(
      'How do I sell on utang?',
      'At checkout, choose Credit, then choose the customer or add a new one. Enter a '
          'down payment, or 0 if there is none. The rest is added to what they owe.',
    ),
    HelpArticle(
      'How do I record an utang payment?',
      'Go to Account > Utang (credit), open the customer and tap Record payment. Enter '
          'how much they paid.',
    ),
    HelpArticle(
      'What is a credit limit?',
      'When you add a customer you can set the most they may owe. If a sale would put '
          'them over it, the app asks before it continues.',
    ),
    HelpArticle(
      'Do other cashiers see the same utang?',
      'Yes. Customers and their balances are shared with the other cashiers in your '
          'branch, so a customer can pay during anyone\'s shift.',
    ),
  ]),
  HelpTopic('Shift and expenses', Icons.badge_outlined, [
    HelpArticle(
      'How do I start and end my shift?',
      'Go to Account > Start my shift and count the change fund in the drawer. At the '
          'end, open My shift and tap End shift and count cash to enter what is in the '
          'drawer.',
    ),
    HelpArticle(
      'Where do I record expenses?',
      'Open the Analytics tab and go to Expenses, or ask the assistant, for example '
          '"add expense utilities 250".',
    ),
  ]),
  HelpTopic('Assistant', Icons.smart_toy_outlined, [
    HelpArticle(
      'What can the assistant do?',
      'Tap the assistant button and type what you need, for example "sell 2 [product] '
          'cash 50", "who owes utang?", "add expense utilities 250" or "generate sales '
          'report today". Start with "draft only" to fill the cart without finishing '
          'the sale.',
    ),
  ]),
  HelpTopic('Sync and offline', Icons.cloud_outlined, [
    HelpArticle(
      'Does the app work without internet?',
      'Yes, on Android and Windows. Sales are saved on the device first and sent when '
          'the internet is back. The web version works only while online.',
    ),
    HelpArticle(
      'How do I know my sales were sent?',
      'Account > Branch stock sync shows Live when everything is sent, or how many '
          'changes are still waiting to send.',
    ),
    HelpArticle(
      'Which branch does this device record sales for?',
      'Staff record sales for the branch the owner assigned them. An owner can change '
          'it in Account > This phone\'s branch, before the day\'s first sale.',
    ),
  ]),
];
