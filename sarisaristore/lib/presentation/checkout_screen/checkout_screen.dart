import '../../core/staff_role.dart';
import '../../core/pos_rules.dart';
import '../../data/database/database_helper.dart';
// ignore_for_file: unused_element, unused_local_variable

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:sizer/sizer.dart';

import '../../core/app_export.dart';
import '../../core/cart_handoff.dart';
import '../../data/models/product_model.dart';
import '../../services/transaction_service.dart';
import '../../services/shift_service.dart';
import '../../services/utang_service.dart';
import '../shift/shift_screen.dart';
import '../utang/utang_screen.dart';
import './widgets/cart_item_widget.dart';

class CheckoutScreen extends StatefulWidget {
  final Map<String, dynamic>? product;
  final bool cartOnly;
  final List<Map<String, dynamic>>? cartItems;

  /// Who is buying, filled in already (a customer's "Buy again").
  final CheckoutCustomer? customer;

  const CheckoutScreen({
    super.key,
    this.product,
    this.cartOnly = false,
    this.cartItems,
    this.customer,
  });

  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  final TransactionService _transactionService = TransactionService();

  List<Map<String, dynamic>> _cartItems = []; // {productId, product, quantity}
  bool _isProcessing = false;

  // Single product checkout state
  int _singleProductQuantity = 1;

  // Payment state: cash is the usual way to pay, so it starts selected.
  final TextEditingController _paymentController = TextEditingController();
  String? _selectedPaymentMethod = 'cash';
  double? _paymentAmount;

  // Customer state
  String? _customerName;
  String? _customerContact;
  bool _showCustomerDetails = false;

  // Utang (credit) sale: who owes the store.
  Customer? _utangCustomer;

  @override
  void initState() {
    super.initState();
    PosRules.revision.addListener(_rulesChanged);
    StaffRole.revision.addListener(_rulesChanged);
    _loadPricing();
    // Initialize cart items from arguments if provided
    // The same list as the Products tab, so items removed here leave its cart too.
    if (widget.cartItems != null) {
      _cartItems = widget.cartItems!;
    }
    final customer = widget.customer;
    if (customer != null) {
      _customerName = customer.name;
      _customerContact = customer.contact;
      _showCustomerDetails = true;
      // Picked already if the cashier switches to Credit.
      _utangCustomer = customer.utang;
    }
  }

  void _rulesChanged() {
    setState(() {
      _offer = null;
      _paymentAmount = null;
      _paymentController.clear();
    });
    _loadPricing();
  }

  @override
  void dispose() {
    PosRules.revision.removeListener(_rulesChanged);
    StaffRole.revision.removeListener(_rulesChanged);
    _paymentController.dispose();
    super.dispose();
  }

  /// Utang (credit) needs no payment now, only a down payment up to the total.
  /// Cash and GCash must cover the total.
  bool _paymentCovers(double total) => _selectedPaymentMethod == 'credit'
      ? (_paymentAmount ?? 0) <= total
      : (_paymentAmount ?? -1) >= total;

  /// What the customer gets back (never negative; utang has none).
  double _changeFor(double total) => _selectedPaymentMethod == 'credit'
      ? 0
      : ((_paymentAmount ?? 0) - total).clamp(0, double.infinity).toDouble();

  void _payExact(double total) {
    setState(() {
      _paymentAmount = total;
      _paymentController.text = total.toStringAsFixed(2);
    });
  }

  void _updateCartQuantity(int index, int newQuantity) {
    if (newQuantity <= 0) {
      _removeFromCart(index);
      return;
    }

    final product = _cartItems[index]['productModel'] as ProductModel;
    if (newQuantity > product.stock) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Insufficient stock. Available: ${product.stock}'),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    setState(() {
      _cartItems[index]['quantity'] = newQuantity;
    });
    HapticFeedback.lightImpact();
  }

  void _removeFromCart(int index) {
    setState(() {
      _cartItems.removeAt(index);
    });
    HapticFeedback.mediumImpact();
  }

  Offer? _offer;
  Map<int,Map> _taxes={};
  Future<void> _loadPricing()async{
    try{
      final db=await DatabaseHelper.instance.database;
      final rows=await db.query('products',columns:['id','barcode','tax_mode','benefit_eligible']);
      if(mounted)setState(()=>_taxes={for(final r in rows)r['id'] as int:r});
    }catch(e){debugPrint('Product tax lookup failed: $e');}
  }
  PriceLine _line(int? id,double price,int count){
    final tax=_taxes[id];
    return PriceLine((price*100).round()*count,quantity:count,barcode:tax?['barcode'],eligible:tax?['benefit_eligible']==1,
      standard:(tax?['tax_mode']??'standard')=='standard');
  }
  List<PriceLine> get _cartLines=>_cartItems.map((item){
    final p=item['productModel'] as ProductModel;
    return _line(p.id,p.sellingPrice,item['quantity'] as int);
  }).toList();
  double get _cartTotal=>Ticket(_cartLines,_offer,PosRules.vat).total/100;
  Widget _discountPicker(List<PriceLine> lines){
    if(!StaffRole.allows('discounts') || PosRules.offers.isEmpty)return const SizedBox.shrink();
    final ticket=Ticket(lines,_offer,PosRules.vat);
    return Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Column(children:[
      DropdownButtonFormField<String>(
        isExpanded:true,decoration:const InputDecoration(labelText:'Discount or promotion'),
        value:_offer?.name??'',
        items:[const DropdownMenuItem(value:'',child:Text('No discount')),
          for(final r in PosRules.offers) DropdownMenuItem(value:r.name,
            enabled:lines.any(r.applies),
            child:Text(r.label,overflow:TextOverflow.ellipsis))],
        onChanged:_isProcessing?null:(name)async{
          final offer=PosRules.offers.where((r)=>r.name==name).firstOrNull;
          if(offer?.benefit==true){
            final verified=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
              title:Text(offer!.name),content:const Text('Confirm valid ID and eligibility. Only marked products qualify. Separate any items for other buyers before checkout.'),
              actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),
                FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Verified'))]));
            if(!mounted)return;
            if(!StaffRole.allows('discounts') || !PosRules.offers.any((r)=>r.label==offer!.label) || verified!=true){setState(()=>_offer=null);return;}
          }
          setState((){_offer=offer;_paymentController.clear();_paymentAmount=null;});
        },key:ValueKey(_offer?.name??'no-offer')),
      if (_offer!=null && !lines.any(_offer!.applies)) const Text('This offer no longer applies. Choose another offer or No discount.'),
      if(_offer!=null)Text('Discount ₱${(ticket.discount/100).toStringAsFixed(2)} · VAT removed ₱${(ticket.relief/100).toStringAsFixed(2)}'),
    ]));
  }

  Future<Map<String, dynamic>?> _showPaymentDialog(double totalAmount) async {
    _selectedPaymentMethod = null;
    _paymentAmount = null;

    return await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (context) => StatefulBuilder(
        builder: (context, setState) => AlertDialog(
          title: const Text('Payment Details'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Total Amount: ₱${totalAmount.toStringAsFixed(2)}',
                  style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                    color: AppTheme.primaryLight,
                  ),
                ),
                const SizedBox(height: 14),

                // Payment Method Selection
                Text(
                  'Payment Method',
                  style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: RadioListTile<String>(
                        title: const Text('Cash'),
                        value: 'cash',
                        groupValue: _selectedPaymentMethod,
                        onChanged: (value) {
                          setState(() {
                            _selectedPaymentMethod = value;
                          });
                        },
                        dense: true,
                      ),
                    ),
                    Expanded(
                      child: RadioListTile<String>(
                        title: const Text('GCash'),
                        value: 'gcash',
                        groupValue: _selectedPaymentMethod,
                        onChanged: (value) {
                          setState(() {
                            _selectedPaymentMethod = value;
                          });
                        },
                        dense: true,
                      ),
                    ),
                  ],
                ),
                Row(
                  children: [
                    Expanded(
                      child: RadioListTile<String>(
                        title: const Text('Credit'),
                        value: 'credit',
                        groupValue: _selectedPaymentMethod,
                        onChanged: (value) {
                          setState(() {
                            _selectedPaymentMethod = value;
                          });
                        },
                        dense: true,
                      ),
                    ),
                  ],
                ),

                const SizedBox(height: 14),

                // Payment Amount Input
                Text(
                  'Payment Amount',
                  style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  keyboardType: TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(
                    hintText: 'Enter payment amount',
                    prefixText: '₱',
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  onChanged: (value) {
                    _paymentAmount = double.tryParse(value) ?? 0.0;
                  },
                ),

                const SizedBox(height: 10),

                // Change Display
                if (_paymentAmount != null &&
                    _paymentAmount! >= totalAmount) ...[
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: AppTheme.successLight.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: AppTheme.successLight.withValues(alpha: 0.3),
                      ),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Change:',
                          style:
                              AppTheme.lightTheme.textTheme.bodyLarge?.copyWith(
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        Text(
                          '₱${(_paymentAmount! - totalAmount).toStringAsFixed(2)}',
                          style:
                              AppTheme.lightTheme.textTheme.bodyLarge?.copyWith(
                            fontWeight: FontWeight.w700,
                            color: AppTheme.successLight,
                          ),
                        ),
                      ],
                    ),
                  ),
                ] else if (_paymentAmount != null &&
                    _paymentAmount! < totalAmount) ...[
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: AppTheme.errorLight.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: AppTheme.errorLight.withValues(alpha: 0.3),
                      ),
                    ),
                    child: Text(
                      'Insufficient payment amount',
                      style: AppTheme.lightTheme.textTheme.bodyMedium?.copyWith(
                        color: AppTheme.errorLight,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: (_selectedPaymentMethod != null &&
                      _paymentAmount != null &&
                      _paymentAmount! >= totalAmount)
                  ? () => Navigator.pop(context, {
                        'paymentMethod': _selectedPaymentMethod,
                        'paymentAmount': _paymentAmount,
                        'change': _paymentAmount! - totalAmount,
                      })
                  : null,
              style: ElevatedButton.styleFrom(
                backgroundColor: AppTheme.primaryLight,
                foregroundColor: Colors.white,
              ),
              child: const Text('Complete Payment'),
            ),
          ],
        ),
      ),
    );
  }

  /// Selling needs an open shift; an utang sale needs a customer.
  Future<bool> _readyToSell(double total) async {
    if (!await ensureOnShift(context)) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Start your shift before selling.')),
        );
      }
      return false;
    }
    try {
      await ShiftService.instance.takeCheckout();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
      return false;
    }
    if (!mounted) return false;
    if (_selectedPaymentMethod != 'credit') return true;
    _utangCustomer ??= await pickUtangCustomer(context);
    if (!mounted) return false;
    if (_utangCustomer == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Choose who is buying on utang.')),
      );
      return false;
    }
    final down = _paymentAmount ?? 0;
    if (down > total) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text('The down payment is more than the total.')),
      );
      return false;
    }
    final c = _utangCustomer!;
    final after = c.balance + total - down;
    if (c.creditLimit != null && after > c.creditLimit!) {
      final go = await showDialog<bool>(
        context: context,
        builder: (_) => AlertDialog(
          title: const Text('Over the credit limit'),
          content: Text(
              '${c.name} would owe ₱${after.toStringAsFixed(2)}, over their limit of '
              '₱${c.creditLimit!.toStringAsFixed(2)}. Continue anyway?'),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Cancel')),
            TextButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Continue')),
          ],
        ),
      );
      return go == true;
    }
    return true;
  }

  /// Shown under the payment methods when "Credit" (utang) is picked.
  Widget _utangCustomerTile(double total) {
    if (_selectedPaymentMethod != 'credit') return const SizedBox.shrink();
    final c = _utangCustomer;
    final owed = total - (_paymentAmount ?? 0).clamp(0, total);
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppTheme.warningLight.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppTheme.warningLight.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          const Icon(Icons.menu_book_rounded, color: AppTheme.warningLight),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                    c == null
                        ? 'Utang: choose the customer'
                        : 'Utang: ${c.name}',
                    style: const TextStyle(fontWeight: FontWeight.w700)),
                Text(
                  c == null
                      ? 'Down payment is optional; enter 0 if none.'
                      : 'Adds ₱${owed.toStringAsFixed(2)}${c.balance > 0 ? ' (now owes ₱${c.balance.toStringAsFixed(2)})' : ''}',
                  style: const TextStyle(fontSize: 12),
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: () async {
              final picked = await pickUtangCustomer(context);
              if (picked != null) setState(() => _utangCustomer = picked);
            },
            child: Text(c == null ? 'Choose' : 'Change'),
          ),
        ],
      ),
    );
  }

  /// After a sale: its receipt, which the cashier can print or share.
  void _showReceipt(int saleId, {Object? result}) {
    Navigator.pushReplacementNamed(
      context,
      AppRoutes.receipt,
      arguments: {'transactionId': saleId, 'justSold': true},
      result: result,
    );
  }

  Future<void> _completePurchase() async {
    if (_cartItems.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Cart is empty'),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (_selectedPaymentMethod == null ||
        (_paymentAmount == null && _selectedPaymentMethod != 'credit')) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content:
              Text('Please select payment method and enter payment amount'),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (!await _readyToSell(_cartTotal)) return;

    if (_selectedPaymentMethod != 'credit' && _paymentAmount! < _cartTotal) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Payment amount is insufficient'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    setState(() {
      _isProcessing = true;
    });

    try {
      // Prepare transaction items
      final transactionItems = _cartItems.map((item) {
        final productModel = item['productModel'] as ProductModel;
        return {
          'productId': productModel.id as int,
          'quantity': item['quantity'] as int,
        };
      }).toList();

      // Create transaction with payment data (this will decrease stock automatically)
      final saleId = await _transactionService.createTransaction(
        transactionItems,
        offer:_offer,expectedCents:(_cartTotal*100).round(),
        paymentMethod: _selectedPaymentMethod!,
        paymentAmount: _paymentAmount ?? 0,
        customerName: _selectedPaymentMethod == 'credit'
            ? (_utangCustomer?.name ?? _customerName)
            : _customerName,
        customerContact: _selectedPaymentMethod == 'credit'
            ? (_utangCustomer?.contact ?? _customerContact)
            : _customerContact,
        customerId:
            _selectedPaymentMethod == 'credit' ? _utangCustomer?.id : null,
      );

      HapticFeedback.mediumImpact();

      if (mounted) {
        setState(() {
          _cartItems.clear();
          _paymentAmount = null;
        });
        // The receipt takes this page's place; the Products tab gets `true`
        // right away, so it empties its cart and reloads the stock.
        _showReceipt(saleId, result: true);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Error completing purchase: $e'),
            backgroundColor: Colors.red,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isProcessing = false;
        });
      }
    }
  }

  // Single product checkout methods
  void _incrementSingleProductQuantity() {
    if (widget.product != null) {
      final stock = (widget.product!["stock"] as int?) ?? 0;
      if (_singleProductQuantity < stock) {
        setState(() {
          _singleProductQuantity++;
        });
        HapticFeedback.lightImpact();
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Insufficient stock. Available: $stock'),
            backgroundColor: Colors.orange,
          ),
        );
      }
    }
  }

  void _decrementSingleProductQuantity() {
    if (_singleProductQuantity > 1) {
      setState(() {
        _singleProductQuantity--;
      });
      HapticFeedback.lightImpact();
    }
  }

  double get _singleProductTotal=>Ticket(_singleLines,_offer,PosRules.vat).total/100;
  List<PriceLine> get _singleLines {
    if (widget.product == null) return [];
    final price = double.tryParse(
            (widget.product!["sellingPrice"] as String?)?.replaceAll('₱', '') ??
                '0') ??
        0.0;
    return [_line(widget.product!['id'] as int?,price,_singleProductQuantity)];
  }

  Future<void> _completeSingleProductPurchase() async {
    if (widget.product == null) return;

    final stock = (widget.product!["stock"] as int?) ?? 0;
    if (_singleProductQuantity > stock) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Insufficient stock. Available: $stock'),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (_selectedPaymentMethod == null ||
        (_paymentAmount == null && _selectedPaymentMethod != 'credit')) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content:
              Text('Please select payment method and enter payment amount'),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (!await _readyToSell(_singleProductTotal)) return;

    if (_selectedPaymentMethod != 'credit' &&
        _paymentAmount! < _singleProductTotal) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Payment amount is insufficient'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    setState(() {
      _isProcessing = true;
    });

    try {
      // Create transaction for single product
      final transactionItems = [
        {
          'productId': widget.product!["id"] as int,
          'quantity': _singleProductQuantity,
        }
      ];

      final saleId = await _transactionService.createTransaction(
        transactionItems,
        offer:_offer,expectedCents:(_singleProductTotal*100).round(),
        paymentMethod: _selectedPaymentMethod!,
        paymentAmount: _paymentAmount ?? 0,
        customerName: _selectedPaymentMethod == 'credit'
            ? (_utangCustomer?.name ?? _customerName)
            : _customerName,
        customerContact: _selectedPaymentMethod == 'credit'
            ? (_utangCustomer?.contact ?? _customerContact)
            : _customerContact,
        customerId:
            _selectedPaymentMethod == 'credit' ? _utangCustomer?.id : null,
      );

      HapticFeedback.mediumImpact();

      if (mounted) _showReceipt(saleId);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Error completing purchase: $e'),
            backgroundColor: Colors.red,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isProcessing = false;
        });
      }
    }
  }

Widget _paymentChip(String label, String value) {
  final bodyStyle = AppTheme.lightTheme.textTheme.bodyMedium;
    final isSelected = _selectedPaymentMethod == value;

    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: () {
          setState(() {
            _selectedPaymentMethod = value;
          });
        },
        child: Container(
          height: 36,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: isSelected
                ? AppTheme.primaryLight.withValues(alpha: 0.08)
                : AppTheme.lightTheme.colorScheme.surface,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: isSelected
                  ? AppTheme.primaryLight
                  : AppTheme.fieldBorderLight,
              width: isSelected ? 1.5 : 1,
            ),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (isSelected) ...[
                const Icon(Icons.check_circle_rounded,
                    size: 15, color: AppTheme.primaryLight),
                const SizedBox(width: 5),
              ],
              Flexible(
                child: Text(
                  label,
                  style: bodyStyle?.copyWith(
                    color: isSelected
                        ? AppTheme.primaryLight
                        : AppTheme.textPrimaryLight,
                    fontWeight:
                        isSelected ? FontWeight.w700 : FontWeight.w500,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCartOnlyCheckout() {
    final sectionTitleStyle =
        AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
      fontSize: 14,
      fontWeight: FontWeight.w700,
    );
    final labelStyle = AppTheme.lightTheme.textTheme.bodyMedium?.copyWith(
      fontSize: 12,
      fontWeight: FontWeight.w600,
    );
    final bodyStyle = AppTheme.lightTheme.textTheme.bodyMedium?.copyWith(
      fontSize: 13,
    );
    final mutedStyle = AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
      fontSize: 11,
      color: AppTheme.textSecondaryLight,
    );

    InputDecoration compactInputDecoration({
      required String hintText,
      String? prefixText,
      String? iconName,
    }) {
      return InputDecoration(
        hintText: hintText,
        prefixText: prefixText,
        isDense: true,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        prefixIcon: iconName == null
            ? null
            : Padding(
                padding: const EdgeInsets.all(10),
                child: CustomIconWidget(
                  iconName: iconName,
                  color: AppTheme.textSecondaryLight,
                  size: 18,
                ),
              ),
        prefixIconConstraints: const BoxConstraints(
          minWidth: 40,
          minHeight: 40,
        ),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
        ),
      );
    }

    return Scaffold(
      backgroundColor: AppTheme.lightTheme.scaffoldBackgroundColor,
      resizeToAvoidBottomInset: true,
      appBar: AppBar(
        title: const Text('Checkout'),
        backgroundColor: AppTheme.lightTheme.colorScheme.surface,
        foregroundColor: AppTheme.lightTheme.colorScheme.onSurface,
        elevation: 0,
        leading: IconButton(
          onPressed: () => Navigator.pop(context),
          icon: CustomIconWidget(
            iconName: 'arrow_back',
            color: AppTheme.lightTheme.colorScheme.onSurface,
            size: 22,
          ),
        ),
      ),
      body: SafeArea(
        bottom: false,
        child: SingleChildScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: EdgeInsets.fromLTRB(4.w, 12, 4.w, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CustomIconWidget(
                    iconName: 'shopping_cart',
                    color: AppTheme.primaryLight,
                    size: 18,
                  ),
                  const SizedBox(width: 6),
                  Text('Cart (${_cartItems.length})', style: sectionTitleStyle),
                  const SizedBox(width: 6),
                  Text(
                    '${_cartItems.fold<int>(0, (n, item) => n + (item['quantity'] as int))} items',
                    style: mutedStyle,
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed: () => Navigator.pop(context),
                    style: TextButton.styleFrom(
                      visualDensity: VisualDensity.compact,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                    ),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add more'),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              if (_cartItems.isEmpty)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(vertical: 28),
                  decoration: BoxDecoration(
                    color: AppTheme.lightTheme.colorScheme.surface,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppTheme.fieldBorderLight),
                  ),
                  child: Column(
                    children: [
                      CustomIconWidget(
                        iconName: 'shopping_cart',
                        color: AppTheme.textSecondaryLight,
                        size: 40,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Your cart is empty',
                        style: sectionTitleStyle?.copyWith(
                          color: AppTheme.textSecondaryLight,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Add items from the Products tab',
                        style: mutedStyle,
                      ),
                    ],
                  ),
                )
              else
                Column(
                  children: List.generate(_cartItems.length, (index) {
                    return CartItemWidget(
                      product:
                          _cartItems[index]['productModel'] as ProductModel,
                      quantity: _cartItems[index]['quantity'] as int,
                      onQuantityChanged: (newQuantity) {
                        _updateCartQuantity(index, newQuantity);
                      },
                      onRemove: () {
                        _removeFromCart(index);
                      },
                    );
                  }),
                ),
              _discountPicker(_cartLines),
              if (_selectedPaymentMethod != 'credit') ...[
              const SizedBox(height: 10),
              Container(
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.fieldBorderLight),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Customer Details Header with Toggle
                    InkWell(
                      onTap: () {
                        setState(() {
                          _showCustomerDetails = !_showCustomerDetails;
                        });
                      },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 12,
                        ),
                        child: Row(
                          children: [
                            CustomIconWidget(
                              iconName: 'person',
                              color: AppTheme.primaryLight,
                              size: 18,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Customer Details (Optional)',
                                style: sectionTitleStyle,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            CustomIconWidget(
                              iconName: _showCustomerDetails
                                  ? 'expand_less'
                                  : 'expand_more',
                              color: AppTheme.textSecondaryLight,
                              size: 20,
                            ),
                          ],
                        ),
                      ),
                    ),

                    // Customer Input Fields (Conditional)
                    if (_showCustomerDetails) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Customer Name',
                              style: labelStyle,
                            ),
                            const SizedBox(height: 6),
                            TextFormField(
                              initialValue: _customerName,
                              style: bodyStyle,
                              decoration: compactInputDecoration(
                                hintText: 'Enter customer name',
                                iconName: 'person',
                              ),
                              onChanged: (value) {
                                setState(() {
                                  _customerName = value.trim().isEmpty
                                      ? null
                                      : value.trim();
                                });
                              },
                            ),
                            const SizedBox(height: 10),
                            Text(
                              'Contact Number',
                              style: labelStyle,
                            ),
                            const SizedBox(height: 6),
                            TextFormField(
                              initialValue: _customerContact,
                              style: bodyStyle,
                              keyboardType: TextInputType.phone,
                              decoration: compactInputDecoration(
                                hintText: 'Enter contact number',
                                iconName: 'phone',
                              ),
                              onChanged: (value) {
                                setState(() {
                                  _customerContact = value.trim().isEmpty
                                      ? null
                                      : value.trim();
                                });
                              },
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              ],
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.fieldBorderLight),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Payment Details',
                      style: sectionTitleStyle,
                    ),
                    const SizedBox(height: 10),

                    Text(
                      'Payment Method',
                      style: labelStyle,
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        _paymentChip('Cash', 'cash'),
                        const SizedBox(width: 8),
                        _paymentChip('GCash', 'gcash'),
                        const SizedBox(width: 8),
                        _paymentChip('Credit', 'credit'),
                      ],
                    ),
                    _utangCustomerTile(_cartTotal),

                    const SizedBox(height: 12),

                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            _selectedPaymentMethod == 'credit'
                                ? 'Down payment (optional)'
                                : 'Amount received',
                            style: labelStyle,
                          ),
                        ),
                        if (_selectedPaymentMethod != 'credit')
                          TextButton(
                            key: const Key('pay-exact'),
                            onPressed: _cartItems.isEmpty
                                ? null
                                : () => _payExact(_cartTotal),
                            style: TextButton.styleFrom(
                              visualDensity: VisualDensity.compact,
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 8),
                            ),
                            child: const Text('Exact amount'),
                          ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      key: const Key('payment-amount'),
                      controller: _paymentController,
                      style: bodyStyle,
                      keyboardType:
                          TextInputType.numberWithOptions(decimal: true),
                      decoration: compactInputDecoration(
                        hintText: _selectedPaymentMethod == 'credit'
                            ? '0.00'
                            : 'Enter amount received',
                        prefixText: '\u20B1',
                      ),
                      onChanged: (value) {
                        setState(() {
                          _paymentAmount = value.trim().isEmpty
                              ? null
                              : double.tryParse(value) ?? 0.0;
                        });
                      },
                    ),

                    // Change Display
                    if (_selectedPaymentMethod != 'credit' &&
                        _paymentAmount != null &&
                        _paymentAmount! >= _cartTotal) ...[
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: AppTheme.successLight.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppTheme.successLight.withValues(alpha: 0.3),
                          ),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Change:',
                              style: labelStyle,
                            ),
                            Text(
                              '\u20B1${(_paymentAmount! - _cartTotal).toStringAsFixed(2)}',
                              style: sectionTitleStyle?.copyWith(
                                color: AppTheme.successLight,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ] else if (_selectedPaymentMethod != 'credit' &&
                        _paymentAmount != null &&
                        _paymentAmount! < _cartTotal) ...[
                      const SizedBox(height: 10),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: AppTheme.errorLight.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppTheme.errorLight.withValues(alpha: 0.3),
                          ),
                        ),
                        child: Text(
                          'Insufficient payment amount',
                          style: bodyStyle?.copyWith(
                            color: AppTheme.errorLight,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
            ],
          ),
        ),
      ),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Container(
          padding: EdgeInsets.fromLTRB(4.w, 10, 4.w, 12),
          decoration: BoxDecoration(
            color: AppTheme.lightTheme.colorScheme.surface,
            border: Border(
              top: BorderSide(color: AppTheme.fieldBorderLight),
            ),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.08),
                blurRadius: 10,
                offset: const Offset(0, -2),
              ),
            ],
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Total',
                    style: labelStyle?.copyWith(
                      color: AppTheme.textSecondaryLight,
                    ),
                  ),
                  Text(
                    '\u20B1${_cartTotal.toStringAsFixed(2)}',
                    style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                      color: AppTheme.primaryLight,
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: _isProcessing ||
                          _cartItems.isEmpty ||
                          _selectedPaymentMethod == null ||
                          !_paymentCovers(_cartTotal)
                      ? null
                      : _completePurchase,
                  style: ElevatedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    backgroundColor: AppTheme.primaryLight,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: _isProcessing
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            valueColor:
                                AlwaysStoppedAnimation<Color>(Colors.white),
                          ),
                        )
                      : Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            CustomIconWidget(
                              iconName: 'check_circle',
                              color: Colors.white,
                              size: 18,
                            ),
                            const SizedBox(width: 8),
                            Text(
                              'Complete Purchase',
                              style: AppTheme.lightTheme.textTheme.titleMedium
                                  ?.copyWith(
                                color: Colors.white,
                                fontSize: 14,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildSingleProductCheckout() {
    final product = widget.product!;
    final productName = (product["name"] as String?) ?? "Unknown Product";
    final productImage = (product["image"] as String?) ?? "";
    final sellingPrice = (product["sellingPrice"] as String?) ?? "₱0.00";
    final price = double.tryParse(sellingPrice.replaceAll('₱', '')) ?? 0.0;
    final stock = (product["stock"] as int?) ?? 0;
    final category = (product["category"] as String?) ?? "";
    final description = (product["description"] as String?) ?? "";

    return Scaffold(
      backgroundColor: AppTheme.lightTheme.scaffoldBackgroundColor,
      appBar: AppBar(
        title: const Text('Checkout'),
        backgroundColor: AppTheme.lightTheme.colorScheme.surface,
        foregroundColor: AppTheme.lightTheme.colorScheme.onSurface,
        elevation: 0,
        leading: IconButton(
          onPressed: () => Navigator.pop(context),
          icon: CustomIconWidget(
            iconName: 'arrow_back',
            color: AppTheme.lightTheme.colorScheme.onSurface,
            size: 22,
          ),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Product Information Card
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Product Details',
                    style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Product Image
                      Container(
                        width: 56,
                        height: 56,
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(8),
                          color: AppTheme.lightTheme.colorScheme.surface,
                        ),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: CustomImageWidget(
                            imageUrl: productImage,
                            width: 56,
                            height: 56,
                            fit: BoxFit.cover,
                            semanticLabel: productName,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      // Product Info
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              productName,
                              style: AppTheme.lightTheme.textTheme.titleMedium
                                  ?.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              category,
                              style: AppTheme.lightTheme.textTheme.bodyMedium
                                  ?.copyWith(
                                color: AppTheme.textSecondaryLight,
                              ),
                            ),
                            if (description.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Text(
                                description,
                                style: AppTheme.lightTheme.textTheme.bodySmall
                                    ?.copyWith(
                                  color: AppTheme.textSecondaryLight,
                                ),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                            const SizedBox(height: 6),
                            Row(
                              children: [
                                CustomIconWidget(
                                  iconName: 'inventory_2',
                                  color: stock <= 10
                                      ? AppTheme.errorLight
                                      : AppTheme.textSecondaryLight,
                                  size: 16,
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  'Stock: $stock',
                                  style: AppTheme.lightTheme.textTheme.bodySmall
                                      ?.copyWith(
                                    color: stock <= 10
                                        ? AppTheme.errorLight
                                        : AppTheme.textSecondaryLight,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            const SizedBox(height: 16),

            // Quantity Picker Card
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Quantity',
                    style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      // Decrement Button
                      GestureDetector(
                        onTap: _singleProductQuantity > 1
                            ? _decrementSingleProductQuantity
                            : null,
                        child: Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: _singleProductQuantity > 1
                                ? AppTheme.lightTheme.colorScheme.primary
                                : AppTheme.lightTheme.colorScheme.outline
                                    .withValues(alpha: 0.3),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Center(
                            child: CustomIconWidget(
                              iconName: 'remove',
                              color: _singleProductQuantity > 1
                                  ? Colors.white
                                  : AppTheme.lightTheme.colorScheme.outline,
                              size: 22,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 16),
                      // Quantity Display
                      Container(
                        width: 110,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        decoration: BoxDecoration(
                          color: AppTheme.lightTheme.colorScheme.surface,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppTheme.lightTheme.colorScheme.outline
                                .withValues(alpha: 0.3),
                            width: 1,
                          ),
                        ),
                        child: Column(
                          children: [
                            Text(
                              _singleProductQuantity.toString(),
                              style: AppTheme
                                  .lightTheme.textTheme.titleMedium
                                  ?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: AppTheme.lightTheme.colorScheme.primary,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'pieces',
                              style: AppTheme.lightTheme.textTheme.bodySmall
                                  ?.copyWith(
                                color: AppTheme.lightTheme.colorScheme.outline,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 16),
                      // Increment Button
                      GestureDetector(
                        onTap: _singleProductQuantity < stock
                            ? _incrementSingleProductQuantity
                            : null,
                        child: Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: _singleProductQuantity < stock
                                ? AppTheme.lightTheme.colorScheme.primary
                                : AppTheme.lightTheme.colorScheme.outline
                                    .withValues(alpha: 0.3),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Center(
                            child: CustomIconWidget(
                              iconName: 'add',
                              color: _singleProductQuantity < stock
                                  ? Colors.white
                                  : AppTheme.lightTheme.colorScheme.outline,
                              size: 22,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            const SizedBox(height: 16),

            // Price and Total Card
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Price Summary',
                    style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Unit Price:',
                        style: AppTheme.lightTheme.textTheme.bodyLarge,
                      ),
                      Text(
                        sellingPrice,
                        style:
                            AppTheme.lightTheme.textTheme.bodyLarge?.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Quantity:',
                        style: AppTheme.lightTheme.textTheme.bodyLarge,
                      ),
                      Text(
                        '$_singleProductQuantity',
                        style:
                            AppTheme.lightTheme.textTheme.bodyLarge?.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Divider(
                    color: AppTheme.dividerLight,
                    thickness: 1,
                  ),
                  const SizedBox(height: 10),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Total:',
                        style:
                            AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      Text(
                        '₱${_singleProductTotal.toStringAsFixed(2)}',
                        style:
                            AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
                          color: AppTheme.primaryLight,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            const SizedBox(height: 16),

            _discountPicker(_singleLines),
            // Customer Details Section (Optional). Credit asks for the
            // customer under Payment Details instead.
            if (_selectedPaymentMethod != 'credit') ...[
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Customer Details Header with Toggle
                  InkWell(
                    onTap: () {
                      setState(() {
                        _showCustomerDetails = !_showCustomerDetails;
                      });
                    },
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Row(
                          children: [
                            CustomIconWidget(
                              iconName: 'person',
                              color: AppTheme.primaryLight,
                              size: 18,
                            ),
                            const SizedBox(width: 8),
                            Text(
                              'Customer Details (Optional)',
                              style: AppTheme.lightTheme.textTheme.titleMedium
                                  ?.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                        CustomIconWidget(
                          iconName: _showCustomerDetails
                              ? 'expand_less'
                              : 'expand_more',
                          color: AppTheme.textSecondaryLight,
                          size: 18,
                        ),
                      ],
                    ),
                  ),

                  // Customer Input Fields (Conditional)
                  if (_showCustomerDetails) ...[
                    const SizedBox(height: 14),
                    // Customer Name Input
                    Text(
                      'Customer Name',
                      style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      initialValue: _customerName,
                      decoration: InputDecoration(
                        hintText: 'Enter customer name',
                        prefixIcon: CustomIconWidget(
                          iconName: 'person',
                          color: AppTheme.textSecondaryLight,
                          size: 18,
                        ),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      onChanged: (value) {
                        setState(() {
                          _customerName =
                              value.trim().isEmpty ? null : value.trim();
                        });
                      },
                    ),

                    const SizedBox(height: 10),

                    // Customer Contact Input
                    Text(
                      'Contact Number',
                      style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      initialValue: _customerContact,
                      keyboardType: TextInputType.phone,
                      decoration: InputDecoration(
                        hintText: 'Enter contact number',
                        prefixIcon: CustomIconWidget(
                          iconName: 'phone',
                          color: AppTheme.textSecondaryLight,
                          size: 18,
                        ),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      onChanged: (value) {
                        setState(() {
                          _customerContact =
                              value.trim().isEmpty ? null : value.trim();
                        });
                      },
                    ),
                  ],
                ],
              ),
            ),

            const SizedBox(height: 16),
            ],

            // Payment Details Card
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Material(
                // The payment choices draw their ink on this, inside the card.
                type: MaterialType.transparency,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Payment Details',
                      style:
                          AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 10),

                    // Payment Method Selection
                    Text(
                      'Payment Method',
                      style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        _paymentChip('Cash', 'cash'),
                        const SizedBox(width: 8),
                        _paymentChip('GCash', 'gcash'),
                        const SizedBox(width: 8),
                        _paymentChip('Credit', 'credit'),
                      ],
                    ),
                    const SizedBox(height: 8),
                    _utangCustomerTile(_singleProductTotal),

                    const SizedBox(height: 10),

                    // Payment Amount Input
                    Text(
                      'Payment Amount',
                      style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      keyboardType:
                          TextInputType.numberWithOptions(decimal: true),
                      decoration: InputDecoration(
                        hintText: 'Enter payment amount',
                        prefixText: '₱',
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      onChanged: (value) {
                        setState(() {
                          _paymentAmount = double.tryParse(value) ?? 0.0;
                        });
                      },
                    ),

                    // Change Display
                    if (_selectedPaymentMethod != 'credit' &&
                        _paymentAmount != null &&
                        _paymentAmount! >= _singleProductTotal) ...[
                      const SizedBox(height: 6),
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: AppTheme.successLight.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppTheme.successLight.withValues(alpha: 0.3),
                          ),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Change:',
                              style: AppTheme.lightTheme.textTheme.bodyLarge
                                  ?.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            Text(
                              '₱${(_paymentAmount! - _singleProductTotal).toStringAsFixed(2)}',
                              style: AppTheme.lightTheme.textTheme.bodyLarge
                                  ?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: AppTheme.successLight,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ] else if (_selectedPaymentMethod != 'credit' &&
                        _paymentAmount != null &&
                        _paymentAmount! < _singleProductTotal) ...[
                      const SizedBox(height: 6),
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(
                          color: AppTheme.errorLight.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: AppTheme.errorLight.withValues(alpha: 0.3),
                          ),
                        ),
                        child: Text(
                          'Insufficient payment amount',
                          style: AppTheme.lightTheme.textTheme.bodyMedium
                              ?.copyWith(
                            color: AppTheme.errorLight,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),

            const SizedBox(height: 16),

            // Action Buttons
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed:
                        _isProcessing ? null : () => Navigator.pop(context),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: Text(
                      'Cancel',
                      style:
                          AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: ElevatedButton(
                    onPressed: _isProcessing ||
                            stock == 0 ||
                            _selectedPaymentMethod == null ||
                            !_paymentCovers(_singleProductTotal)
                        ? null
                        : _completeSingleProductPurchase,
                    style: ElevatedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      backgroundColor: AppTheme.primaryLight,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: _isProcessing
                        ? SizedBox(
                            width: 18,
                            height: 18,
                            child: const CircularProgressIndicator(
                              strokeWidth: 2,
                              valueColor:
                                  AlwaysStoppedAnimation<Color>(Colors.white),
                            ),
                          )
                        : Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              CustomIconWidget(
                                iconName: 'shopping_cart',
                                color: Colors.white,
                                size: 18,
                              ),
                              const SizedBox(width: 8),
                              Text(
                                'Buy',
                                style: AppTheme.lightTheme.textTheme.titleMedium
                                    ?.copyWith(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                  ),
                ),
              ],
            ),

            const SizedBox(height: 10),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Show single product checkout if product is provided
    if (widget.product != null) {
      return _buildSingleProductCheckout();
    }

    // Show cart-only checkout if cartOnly is true
    if (widget.cartOnly) {
      return _buildCartOnlyCheckout();
    }

    // Default to cart-only if no specific mode
    return _buildCartOnlyCheckout();
  }
}
