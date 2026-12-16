import 'package:flutter/material.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../lib/core/api_client.dart';
import '../lib/widgets/staff_tasks.dart';

void main() {
  testWidgets('owner assigns a task and staff completes it', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final tasks = <Map<String, dynamic>>[];
    final mock = InterceptorsWrapper(onRequest: (request, handler) {
      if (request.method == 'POST') {
        expect(request.data['userId'], 'employee');
        tasks.add({
          'id': 'test',
          'title': request.data['title'],
          'updated_at': '2026-01-01T00:00:00Z',
          'status': 'open'
        });
      }
      if (request.method == 'PUT') {
        expect(request.path, '/users/tasks/test');
        tasks.first['status'] = request.data['status'];
      }
      handler.resolve(Response(
          requestOptions: request, statusCode: 200, data: {'tasks': tasks}));
    });
    apiClient.interceptors.insert(0, mock);
    addTearDown(() => apiClient.interceptors.remove(mock));
    await tester.pumpWidget(const MaterialApp(
        home: StaffTasks(staff: {'id': 'employee', 'name': 'Ana'})));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Check stock');
    await tester.pump();
    await tester.tap(find.text('Assign task'));
    await tester.pumpAndSettle();
    expect(find.text('Check stock'), findsOneWidget);
    await tester
        .pumpWidget(const MaterialApp(home: StaffTasks(key: Key('employee'))));
    await tester.pumpAndSettle();
    expect(find.text('Assign task'), findsNothing);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    expect(tasks.single['status'], 'done');
    expect(find.textContaining('Completed'), findsOneWidget);
  });
}
