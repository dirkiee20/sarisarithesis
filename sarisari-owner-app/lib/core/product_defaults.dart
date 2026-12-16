import 'dart:math';

const defaultCategories = [
  'Snacks',
  'Drinks',
  'Canned Goods',
  'Instant Noodles',
  'Condiments',
  'Rice & Grains',
  'Soap & Shampoo',
  'Detergent',
  'Medicine',
  'Others',
];

// Keep defaults in a stable order, then include the store's own labels.
List<String> categoryOptions(Iterable<String> existing) {
  final seen = {'uncategorized'};
  final custom = existing
      .map((s) => s.trim())
      .where((s) => s.isNotEmpty)
      .toList()
    ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
  return [...defaultCategories, ...custom]
      .where((s) => seen.add(s.toLowerCase()))
      .toList();
}

/// Restricted circulation EAN-13 for labels used inside this store.
String internalBarcode() {
  final random = Random.secure();
  final digits = [2, for (var i = 0; i < 11; i++) random.nextInt(10)];
  var sum = 0;
  for (var i = 0; i < digits.length; i++) {
    sum += digits[i] * (i.isEven ? 1 : 3);
  }
  return '${digits.join()}${(10 - sum % 10) % 10}';
}

String suggestCategory(String name, Iterable<String> choices) {
  final words = name.toLowerCase().split(RegExp('[^a-z0-9]+')).toSet()
    ..remove('');
  if (words.isEmpty) return '';
  const labels = {
    'Electronics':
        'usb mouse keyboard monitor ssd hdd ram gpu processor motherboard laptop computer adapter charger cable printer ink hdmi router headphones headset battery batteries webcam ethernet flashdrive',
    'Medicine':
        'paracetamol biogesic aspirin ibuprofen vitamins medicine neozep',
    'Tobacco & Alcohol': 'beer gin brandy rum cigarettes tobacco',
    'Detergent':
        'detergent laundry bleach fabric downy ariel tide dishwashing cleaner zonrox',
    'Soap & Shampoo':
        'shampoo conditioner soap toothpaste deodorant lotion colgate sabon palmolive',
    'School & Office': 'pen pencil paper notebook eraser stapler ballpen',
    'Clothing': 'shirt shorts pants socks dress',
    'Canned Goods':
        'sardine sardines sardinas tuna corned meatloaf canned mackerel',
    'Instant Noodles': 'noodle noodles pancit canton ramen mami',
    'Condiments': 'sauce vinegar toyo suka patis ketchup salt pepper',
    'Rice & Grains': 'rice bigas oats oatmeal grains',
    'Drinks':
        'water juice coffee tea milk coke cola sprite pepsi soda milo nescafe kopiko gatas kape',
    'Snacks':
        'chips snack snacks cookie cookies candy biscuits biscuit chocolate bread crackers chippy piattos',
  };
  final options = {for (final c in choices) c.toLowerCase(): c};
  for (final entry in labels.entries) {
    if (!entry.value.split(' ').any(words.contains)) continue;
    return options[entry.key.toLowerCase()] ?? entry.key;
  }
  return 'Others';
}
