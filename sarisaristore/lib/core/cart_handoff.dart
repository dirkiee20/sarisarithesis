import '../services/utang_service.dart';

/// Who is buying, to fill in at checkout.
class CheckoutCustomer {
  const CheckoutCustomer({required this.name, this.contact, this.utang});

  final String name;
  final String? contact;

  /// Their utang account, picked already if the cashier chooses Credit.
  final Customer? utang;
}

/// A cart made somewhere else (a customer's "Buy again"), waiting for the
/// Products tab to pick it up and open checkout with it.
class PendingCart {
  const PendingCart({required this.items, this.customer});

  /// In the cart's shape: {productId, productModel, quantity}.
  final List<Map<String, dynamic>> items;
  final CheckoutCustomer? customer;
}

class CartHandoff {
  CartHandoff._();

  static PendingCart? _pending;

  static void put(PendingCart cart) => _pending = cart;

  /// The waiting cart, once.
  static PendingCart? take() {
    final cart = _pending;
    _pending = null;
    return cart;
  }
}
