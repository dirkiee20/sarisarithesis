import '../../../core/product_defaults.dart';
import '../../../services/product_service.dart';
import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';

import '../../../core/app_export.dart';

class CategoryPickerWidget extends StatefulWidget {
  final String? selectedCategory;
  final Function(String?) onCategorySelected;
  final String? Function(String?)? validator;

  const CategoryPickerWidget({
    super.key,
    required this.selectedCategory,
    required this.onCategorySelected,
    this.validator,
  });

  @override
  State<CategoryPickerWidget> createState() => _CategoryPickerWidgetState();
}

class _CategoryPickerWidgetState extends State<CategoryPickerWidget> {
  List<String> _categories = defaultCategories;

  Future<void> _loadCategories() async {
    try {
      final products = await ProductService().getAllProducts();
      if (mounted)
        setState(() =>
            _categories = categoryOptions(products.map((p) => p.category)));
    } catch (_) {
      // The built-in choices are always available offline.
    }
  }

  @override
  void initState() {
    super.initState();
    _loadCategories();
  }

  String _icon(String name) => switch (name) {
        'Medicine' => 'medical_services',
        'Drinks' => 'local_drink',
        'Detergent' => 'home',
        'Soap & Shampoo' => 'face',
        'Others' => 'category',
        _ => defaultCategories.contains(name) ? 'restaurant' : 'category',
      };

  Future<void> _customCategory(BuildContext sheet) async {
    String value = '';
    final name = await showDialog<String>(
      context: sheet,
      builder: (dialog) => AlertDialog(
        title: const Text('Custom category'),
        content: TextField(
          autofocus: true,
          maxLength: 60,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Category name'),
          onChanged: (text) => value = text.trim(),
          onSubmitted: (text) {
            if (text.trim().isNotEmpty) Navigator.pop(dialog, text.trim());
          },
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialog),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () {
                if (value.isNotEmpty) Navigator.pop(dialog, value);
              },
              child: const Text('Use category')),
        ],
      ),
    );
    if (!mounted || !sheet.mounted || name == null) return;
    widget.onCategorySelected(_categories.firstWhere(
        (c) => c.toLowerCase() == name.toLowerCase(),
        orElse: () => name));
    Navigator.pop(sheet);
  }

  void _showCategoryPicker() {
    showModalBottomSheet(
      context: context,
      backgroundColor: AppTheme.lightTheme.colorScheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      isScrollControlled: true,
      builder: (context) => DraggableScrollableSheet(
        initialChildSize: 0.7,
        maxChildSize: 0.9,
        minChildSize: 0.5,
        expand: false,
        builder: (context, scrollController) => Container(
          padding: AppTheme.formCardPadding,
          child: Column(
            children: [
              Container(
                width: 12.w,
                height: 0.5.h,
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.outline,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Select Category',
                style: AppTheme.lightTheme.textTheme.titleMedium,
              ),
              const SizedBox(height: 12),
              Expanded(
                child: ListView.builder(
                  controller: scrollController,
                  itemCount: _categories.length + 1,
                  itemBuilder: (context, index) {
                    if (index == _categories.length) {
                      return ListTile(
                          leading: const Icon(Icons.add),
                          title: const Text('Custom category'),
                          onTap: () => _customCategory(context));
                    }
                    final category = _categories[index];
                    final isSelected = widget.selectedCategory == category;

                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: InkWell(
                        onTap: () {
                          widget.onCategorySelected(category);
                          Navigator.pop(context);
                        },
                        borderRadius: BorderRadius.circular(12),
                        child: Container(
                          padding: AppTheme.formCardPadding,
                          decoration: BoxDecoration(
                            color: isSelected
                                ? AppTheme.lightTheme.colorScheme.primary
                                    .withValues(alpha: 0.1)
                                : AppTheme.lightTheme.colorScheme.surface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: isSelected
                                  ? AppTheme.lightTheme.colorScheme.primary
                                  : AppTheme.lightTheme.colorScheme.outline
                                      .withValues(alpha: 0.3),
                              width: isSelected ? 2 : 1,
                            ),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 12.w,
                                height: 12.w,
                                decoration: BoxDecoration(
                                  color: isSelected
                                      ? AppTheme.lightTheme.colorScheme.primary
                                      : AppTheme.lightTheme.colorScheme.outline
                                          .withValues(alpha: 0.2),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Center(
                                  child: CustomIconWidget(
                                    iconName: _icon(category),
                                    color: isSelected
                                        ? Colors.white
                                        : AppTheme
                                            .lightTheme.colorScheme.outline,
                                    size: 22,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      category,
                                      style: AppTheme
                                          .lightTheme.textTheme.titleSmall
                                          ?.copyWith(
                                        color: isSelected
                                            ? AppTheme
                                                .lightTheme.colorScheme.primary
                                            : AppTheme.lightTheme.colorScheme
                                                .onSurface,
                                        fontWeight: isSelected
                                            ? FontWeight.w600
                                            : FontWeight.w500,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (isSelected)
                                CustomIconWidget(
                                  iconName: 'check_circle',
                                  color:
                                      AppTheme.lightTheme.colorScheme.primary,
                                  size: 22,
                                ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Category *',
          style: AppTheme.formLabel,
        ),
        const SizedBox(height: 6),
        GestureDetector(
          onTap: _showCategoryPicker,
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: AppTheme.lightTheme.colorScheme.surface,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: widget.validator != null &&
                        widget.validator!(widget.selectedCategory) != null
                    ? AppTheme.lightTheme.colorScheme.error
                    : AppTheme.fieldBorderLight,
                width: 1,
              ),
            ),
            child: Row(
              children: [
                if (widget.selectedCategory != null) ...[
                  Container(
                    width: 26,
                    height: 26,
                    decoration: BoxDecoration(
                      color: AppTheme.lightTheme.colorScheme.primary
                          .withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Center(
                      child: CustomIconWidget(
                        iconName: _icon(widget.selectedCategory!),
                        color: AppTheme.lightTheme.colorScheme.primary,
                        size: 16,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                ],
                Expanded(
                  child: Text(
                    widget.selectedCategory ?? 'Select category',
                    style: AppTheme.lightTheme.textTheme.bodyMedium?.copyWith(
                      color: widget.selectedCategory != null
                          ? AppTheme.lightTheme.colorScheme.onSurface
                          : AppTheme.lightTheme.colorScheme.outline,
                    ),
                  ),
                ),
                CustomIconWidget(
                  iconName: 'keyboard_arrow_down',
                  color: AppTheme.lightTheme.colorScheme.outline,
                  size: 20,
                ),
              ],
            ),
          ),
        ),
        if (widget.validator != null &&
            widget.validator!(widget.selectedCategory) != null) ...[
          const SizedBox(height: 4),
          Text(
            widget.validator!(widget.selectedCategory)!,
            style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
              color: AppTheme.lightTheme.colorScheme.error,
            ),
          ),
        ],
      ],
    );
  }
}
