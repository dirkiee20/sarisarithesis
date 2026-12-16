/// Transaction model for sales records
class TransactionModel {
  final int? id;
  final String transactionNumber;
  final double totalAmount;
  final String? offerName;
  final double discount,vat,vatRelief;
  final double totalProfit;
  final DateTime transactionDate;
  final String? notes;
  final String? paymentMethod;
  final double? paymentAmount;
  final double? changeAmount;
  final String? customerName;
  final String? customerContact;
  final DateTime createdAt;

  /// Who made the sale. The repository fills `cashier_name` right after the
  /// insert, so it is read from the database but not written by [toMap].
  final String? cashierName;

  /// The signed-in user who made the sale (read from the database).
  final String? cashierId;

  TransactionModel({
    this.id,
    String? transactionNumber,
    required this.totalAmount,
    this.offerName,this.discount=0,this.vat=0,this.vatRelief=0,
    required this.totalProfit,
    DateTime? transactionDate,
    this.notes,
    this.paymentMethod,
    this.paymentAmount,
    this.changeAmount,
    this.customerName,
    this.customerContact,
    DateTime? createdAt,
    this.cashierName,
    this.cashierId,
  })  : transactionNumber = transactionNumber ?? _generateTransactionNumber(),
        transactionDate = transactionDate ?? DateTime.now(),
        createdAt = createdAt ?? DateTime.now();

  static String _generateTransactionNumber() {
    final now = DateTime.now();
    return 'TXN-${now.year}${now.month.toString().padLeft(2, '0')}${now.day.toString().padLeft(2, '0')}-${now.millisecondsSinceEpoch.toString().substring(7)}';
  }

  /// Convert to Map for database storage
  Map<String, dynamic> toMap() {
    return {
      'id': id,
      'transaction_number': transactionNumber,
      'total_amount': totalAmount,
      'offer_name':offerName,'discount':discount,'vat':vat,'vat_relief':vatRelief,
      'total_profit': totalProfit,
      'transaction_date': transactionDate.toIso8601String(),
      'notes': notes,
      'payment_method': paymentMethod,
      'payment_amount': paymentAmount,
      'change_amount': changeAmount,
      'customer_name': customerName,
      'customer_contact': customerContact,
      'created_at': createdAt.toIso8601String(),
    };
  }

  /// Create from Map (database result)
  factory TransactionModel.fromMap(Map<String, dynamic> map) {
    final paymentAmountValue = map['payment_amount'];
    final changeAmountValue = map['change_amount'];
    final transactionDateValue = map['transaction_date'];
    final createdAtValue = map['created_at'] ?? transactionDateValue;

    return TransactionModel(
      id: map['id'] is int ? map['id'] as int : null,
      transactionNumber: map['transaction_number'] as String?,
      offerName:map['offer_name'] as String?,
      discount:(map['discount'] as num?)?.toDouble()??0,
      vat:(map['vat'] as num?)?.toDouble()??0,
      vatRelief:(map['vat_relief'] as num?)?.toDouble()??0,
      totalAmount: (map['total_amount'] as num?)?.toDouble() ?? 0,
      totalProfit: (map['total_profit'] as num?)?.toDouble() ?? 0,
      transactionDate: transactionDateValue != null
          ? DateTime.parse(transactionDateValue as String)
          : DateTime.now(),
      notes: map['notes'] as String?,
      paymentMethod: map['payment_method'] as String?,
      paymentAmount:
          paymentAmountValue is num ? paymentAmountValue.toDouble() : null,
      changeAmount:
          changeAmountValue is num ? changeAmountValue.toDouble() : null,
      customerName: map['customer_name'] as String?,
      customerContact: map['customer_contact'] as String?,
      createdAt: createdAtValue != null
          ? DateTime.parse(createdAtValue as String)
          : DateTime.now(),
      cashierName: map['cashier_name'] as String?,
      cashierId: map['cashier_id']?.toString(),
    );
  }

  @override
  String toString() {
    return 'TransactionModel(id: $id, transactionNumber: $transactionNumber, totalAmount: $totalAmount)';
  }
}
