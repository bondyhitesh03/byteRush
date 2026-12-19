import type { QLang } from '../../utils/languages';

// A small, real example project per language for trying Project Intelligence. It deliberately contains a circular
// import, an unused function, a missing module and a recursive function, so every view has something to show.
export const EXAMPLE_NAME = 'Intelligence demo';
export function exampleProject(lang: QLang): { main: string; files: { path: string; content: string }[] } {
  if (lang === 'python') return { main: 'main.py', files: [
    { path: 'main.py', content: '"""Shop demo: builds a cart and prints the total."""\nfrom shop.cart import Cart\nfrom shop.pricing import total_with_tax\n\n\ndef main():\n    cart = Cart()\n    cart.add("apple", 3)\n    cart.add("pear", 2)\n    print("Total:", total_with_tax(cart))\n\n\nif __name__ == "__main__":\n    main()\n' },
    { path: 'shop/__init__.py', content: '' },
    { path: 'shop/cart.py', content: '"""A shopping cart: items and their prices."""\nfrom shop.pricing import price_of\n\n\nclass Cart:\n    def __init__(self):\n        self.items = []\n\n    def add(self, name, qty):\n        self.items.append((name, qty, price_of(name)))\n\n    def subtotal(self):\n        return sum(q * p for _, q, p in self.items)\n' },
    { path: 'shop/pricing.py', content: '"""Prices and tax."""\nimport json\nfrom shop.cart import Cart\n\nPRICES = {"apple": 0.5, "pear": 0.75}\n\n\ndef price_of(name):\n    return PRICES.get(name, 1.0)\n\n\ndef total_with_tax(cart):\n    return round(cart.subtotal() * 1.2, 2)\n\n\ndef old_discount(total):\n    unused = 0\n    return total * 0.9\n\n\ndef power(base, n):\n    return 1 if n == 0 else base * power(base, n - 1)\n' },
    { path: 'shop/report.py', content: 'from shop.missing_module import export_csv\n\n\ndef report(cart):\n    return export_csv(cart.items)\n' },
    { path: 'tests/test_pricing.py', content: 'from shop.pricing import price_of\n\n\ndef test_price():\n    assert price_of("apple") == 0.5\n' },
  ] };
  if (lang === 'java') return { main: 'shop/Main.java', files: [
    { path: 'shop/Main.java', content: 'package shop;\n\n// Shop demo: builds a cart and prints the total.\npublic class Main {\n    public static void main(String[] args) {\n        Cart cart = new Cart();\n        cart.add("apple", 3);\n        cart.add("pear", 2);\n        System.out.println("Total: " + Pricing.totalWithTax(cart));\n    }\n}\n' },
    { path: 'shop/Cart.java', content: 'package shop;\n\nimport java.util.ArrayList;\nimport java.util.List;\n\n// A shopping cart: items and their prices.\npublic class Cart {\n    private final List<double[]> items = new ArrayList<>();\n\n    public void add(String name, int qty) {\n        items.add(new double[]{qty, Pricing.priceOf(name)});\n    }\n\n    public double subtotal() {\n        double sum = 0;\n        for (double[] it : items) sum += it[0] * it[1];\n        return sum;\n    }\n}\n' },
    { path: 'shop/Pricing.java', content: 'package shop;\n\n// Prices and tax.\npublic class Pricing {\n    static double priceOf(String name) {\n        return name.equals("apple") ? 0.5 : name.equals("pear") ? 0.75 : 1.0;\n    }\n\n    static double totalWithTax(Cart cart) {\n        return Math.round(cart.subtotal() * 120) / 100.0;\n    }\n\n    private static double oldDiscount(double total) {\n        int unused = 0;\n        return total * 0.9;\n    }\n\n    static long power(long base, int n) {\n        return n == 0 ? 1 : base * power(base, n - 1);\n    }\n}\n' },
    { path: 'shop/report/Report.java', content: 'package shop.report;\n\nimport shop.Cart;\nimport shop.export.CsvExporter;\n\npublic class Report {\n    public String build(Cart cart) {\n        return "subtotal=" + cart.subtotal();\n    }\n}\n' },
  ] };
  if (lang === 'c' || lang === 'cpp') {
    const cpp = lang === 'cpp';
    return { main: cpp ? 'main.cpp' : 'main.c', files: cpp ? [
      { path: 'main.cpp', content: '// Shop demo: builds a cart and prints the total.\n#include <iostream>\n#include "shop/cart.h"\n#include "shop/pricing.h"\n\nint main() {\n  Cart cart;\n  cart.add("apple", 3);\n  cart.add("pear", 2);\n  std::cout << "Total: " << total_with_tax(cart) << std::endl;\n  return 0;\n}\n' },
      { path: 'shop/cart.h', content: '// A shopping cart: items and their prices.\n#pragma once\n#include <string>\n#include <vector>\n\nclass Cart {\n public:\n  void add(const std::string& name, int qty);\n  double subtotal() const;\n private:\n  std::vector<double> lines_;\n};\n' },
      { path: 'shop/cart.cpp', content: '#include "cart.h"\n#include "pricing.h"\n\nvoid Cart::add(const std::string& name, int qty) { lines_.push_back(qty * price_of(name)); }\n\ndouble Cart::subtotal() const {\n  double sum = 0;\n  for (double x : lines_) sum += x;\n  return sum;\n}\n' },
      { path: 'shop/pricing.h', content: '// Prices and tax.\n#pragma once\n#include <string>\nclass Cart;\ndouble price_of(const std::string& name);\ndouble total_with_tax(const Cart& cart);\n' },
      { path: 'shop/pricing.cpp', content: '#include "pricing.h"\n#include "cart.h"\n#include "export.h"\n\ndouble price_of(const std::string& name) { return name == "apple" ? 0.5 : name == "pear" ? 0.75 : 1.0; }\ndouble total_with_tax(const Cart& cart) { return cart.subtotal() * 1.2; }\n\nstatic double old_discount(double total) {\n  int unused = 0;\n  return total * 0.9;\n}\n\nlong power(long base, int n) { return n == 0 ? 1 : base * power(base, n - 1); }\n' },
    ] : [
      { path: 'main.c', content: '// Shop demo: adds up a cart and prints the total.\n#include <stdio.h>\n#include "shop/pricing.h"\n\nint main(void) {\n  double cart = price_of(\'a\') * 3 + price_of(\'p\') * 2;\n  printf("Total: %.2f\\n", total_with_tax(cart));\n  return 0;\n}\n' },
      { path: 'shop/pricing.h', content: '// Prices and tax.\n#ifndef PRICING_H\n#define PRICING_H\ndouble price_of(char code);\ndouble total_with_tax(double subtotal);\n#endif\n' },
      { path: 'shop/pricing.c', content: '#include <string.h>\n#include "pricing.h"\n#include "export.h"\n\ndouble price_of(char code) { return code == \'a\' ? 0.5 : code == \'p\' ? 0.75 : 1.0; }\ndouble total_with_tax(double subtotal) { return subtotal * 1.2; }\n\nstatic double old_discount(double total) {\n  int unused = 0;\n  return total * 0.9;\n}\n\nlong power(long base, int n) { return n == 0 ? 1 : base * power(base, n - 1); }\n' },
    ] };
  }
  return { main: 'main.js', files: [
    { path: 'main.js', content: '// Shop demo: builds a cart and prints the total.\nimport { Cart } from \'./shop/cart.js\';\nimport { totalWithTax } from \'./shop/pricing.js\';\n\nconst cart = new Cart();\ncart.add(\'apple\', 3);\ncart.add(\'pear\', 2);\nconsole.log(\'Total:\', totalWithTax(cart));\n' },
    { path: 'shop/cart.js', content: '// A shopping cart: items and their prices.\nimport { priceOf } from \'./pricing.js\';\n\nexport class Cart {\n  constructor() { this.items = []; }\n  add(name, qty) { this.items.push({ name, qty, price: priceOf(name) }); }\n  subtotal() { return this.items.reduce((s, i) => s + i.qty * i.price, 0); }\n}\n' },
    { path: 'shop/pricing.js', content: '// Prices and tax.\nimport { Cart } from \'./cart.js\';\n\nconst PRICES = { apple: 0.5, pear: 0.75 };\nexport function priceOf(name) { return PRICES[name] ?? 1; }\nexport function totalWithTax(cart) { return Math.round(cart.subtotal() * 120) / 100; }\nfunction oldDiscount(total) { const unused = 0; return total * 0.9; }\nexport function power(base, n) { return n === 0 ? 1 : base * power(base, n - 1); }\n' },
    { path: 'shop/report.js', content: 'import { exportCsv } from \'./export.js\';\n\nexport function report(cart) { return exportCsv(cart.items); }\n' },
    { path: 'tests/pricing.test.js', content: 'import { priceOf } from \'../shop/pricing.js\';\n\ntest(\'apple price\', () => { expect(priceOf(\'apple\')).toBe(0.5); });\n' },
  ] };
}
