import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/api_client.dart';
import 'package:sarisari_owner/core/branch_scope.dart';
import 'package:sarisari_owner/core/owner_data_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const service = OwnerDataService();
  const tea = {
    'id': 'tea',
    'name': 'Tea',
    'category': 'Drinks',
    'selling_price': 25,
    'stock': 0,
  };
  const history = [
    {'product_name': 'Deleted', 'category': 'Drinks', 'units_sold': 4},
    {
      'product_name': 'Tea',
      'category': 'Drinks',
      'units_sold': 2,
      'selling_price': 10,
    },
    {'product_name': 'Tea', 'category': 'Food', 'units_sold': 7},
  ];
  late Map<String, dynamic> stock;
  late Interceptor fake;
  int? stockError;
  late int summaryCalls;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await BranchScope.instance.reset();
    stock = {
      'products': [tea],
      'hasLiveCatalog': true,
    };
    stockError = null;
    summaryCalls = 0;
    fake = InterceptorsWrapper(
      onRequest: (options, handler) {
        if (options.path == '/live/stock' && stockError != null) {
          handler.reject(
            DioException(
              requestOptions: options,
              response: Response(
                requestOptions: options,
                statusCode: stockError,
              ),
            ),
          );
          return;
        }
        if (options.path == '/summaries/products') summaryCalls++;
        final data = switch (options.path) {
          '/branches' => {'branches': []},
          '/summaries/products' => {'products': history},
          '/live/stock' => stock,
          _ => throw StateError(options.path),
        };
        handler.resolve(Response(requestOptions: options, data: data));
      },
    );
    apiClient.interceptors.add(fake);
  });

  tearDown(() => apiClient.interceptors.remove(fake));

  test('only live products appear, including sold-out items', () async {
    final row = (await service.loadProducts()).single;
    expect(row['liveId'], 'tea');
    expect(summaryCalls, 0);
    expect(row['stock'], 0);
    expect(row['price'], '₱25.00');
  });

  test(
    'deleting the last item clears the list even with historical sales',
    () async {
      expect(await service.loadProducts(), hasLength(1));
      stock['products'] = [];
      expect(await service.loadProducts(), isEmpty);
      stock.remove('hasLiveCatalog');
      expect(await service.loadProducts(), isEmpty);
    },
  );

  test('summary-only stores retain their list', () async {
    stock = {'products': [], 'hasLiveCatalog': false};
    expect(await service.loadProducts(), hasLength(history.length));
    expect(summaryCalls, 1);
  });

  test(
    'a temporary live-stock failure cannot reintroduce deleted rows',
    () async {
      stockError = 503;
      await expectLater(service.loadProducts(), throwsA(isA<DioException>()));
    },
  );
}
