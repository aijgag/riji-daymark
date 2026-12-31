/**
 * 内置常见食物种子（源自 UI 原型 v21，37 种，每 100g 营养）。
 * 稳定 id：builtin:<名称>；种子版本升级时只更新未被用户修改过的内置食物，
 * 用户删除的内置食物在同版本内不复活（meta.food_seed_version 记录已播种版本）。
 */
export const FOOD_SEED_VERSION = 1;

export interface SeedFood {
  name: string;
  category: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
  fib: number;
  /** 常用份量 g（v21 的 last） */
  servingGrams: number;
}

export const FOOD_CATEGORIES = ['全部', '主食', '肉蛋奶', '蔬果', '成品', '我的'] as const;

export const BUILTIN_FOODS: SeedFood[] = [
  { name: '米饭（熟）', category: '主食', kcal: 116, p: 3, c: 26, f: 0, fib: 1, servingGrams: 200 },
  { name: '馒头', category: '主食', kcal: 223, p: 7, c: 47, f: 1, fib: 2, servingGrams: 100 },
  { name: '面条（熟）', category: '主食', kcal: 110, p: 4, c: 22, f: 1, fib: 1, servingGrams: 200 },
  { name: '燕麦', category: '主食', kcal: 389, p: 17, c: 66, f: 7, fib: 11, servingGrams: 50 },
  { name: '全麦面包', category: '主食', kcal: 247, p: 13, c: 41, f: 4, fib: 7, servingGrams: 80 },
  { name: '红薯', category: '主食', kcal: 86, p: 2, c: 20, f: 0, fib: 3, servingGrams: 150 },
  { name: '玉米', category: '主食', kcal: 112, p: 4, c: 19, f: 2, fib: 3, servingGrams: 150 },
  { name: '土豆', category: '主食', kcal: 77, p: 2, c: 17, f: 0, fib: 2, servingGrams: 150 },
  { name: '鸡蛋', category: '肉蛋奶', kcal: 144, p: 13, c: 1, f: 10, fib: 0, servingGrams: 100 },
  { name: '牛奶', category: '肉蛋奶', kcal: 54, p: 3, c: 5, f: 3, fib: 0, servingGrams: 250 },
  { name: '无糖酸奶', category: '肉蛋奶', kcal: 62, p: 4, c: 5, f: 3, fib: 0, servingGrams: 150 },
  { name: '鸡胸肉（熟）', category: '肉蛋奶', kcal: 165, p: 31, c: 0, f: 4, fib: 0, servingGrams: 150 },
  { name: '瘦牛肉（生）', category: '肉蛋奶', kcal: 125, p: 20, c: 1, f: 5, fib: 0, servingGrams: 150 },
  { name: '猪里脊（生）', category: '肉蛋奶', kcal: 143, p: 20, c: 1, f: 7, fib: 0, servingGrams: 150 },
  { name: '虾仁', category: '肉蛋奶', kcal: 93, p: 19, c: 1, f: 1, fib: 0, servingGrams: 120 },
  { name: '三文鱼', category: '肉蛋奶', kcal: 208, p: 20, c: 0, f: 13, fib: 0, servingGrams: 120 },
  { name: '豆腐', category: '肉蛋奶', kcal: 82, p: 8, c: 4, f: 4, fib: 1, servingGrams: 150 },
  { name: '豆浆', category: '肉蛋奶', kcal: 31, p: 3, c: 1, f: 2, fib: 1, servingGrams: 300 },
  { name: '大豆分离蛋白', category: '肉蛋奶', kcal: 360, p: 90, c: 2, f: 1, fib: 0, servingGrams: 40 },
  { name: '乳清蛋白粉', category: '肉蛋奶', kcal: 400, p: 80, c: 8, f: 4, fib: 0, servingGrams: 30 },
  { name: '香蕉', category: '蔬果', kcal: 93, p: 1, c: 23, f: 0, fib: 3, servingGrams: 120 },
  { name: '苹果', category: '蔬果', kcal: 53, p: 0, c: 14, f: 0, fib: 2, servingGrams: 180 },
  { name: '橙子', category: '蔬果', kcal: 47, p: 1, c: 12, f: 0, fib: 2, servingGrams: 150 },
  { name: '西兰花', category: '蔬果', kcal: 34, p: 3, c: 7, f: 0, fib: 3, servingGrams: 150 },
  { name: '菠菜', category: '蔬果', kcal: 23, p: 3, c: 4, f: 0, fib: 2, servingGrams: 150 },
  { name: '番茄', category: '蔬果', kcal: 18, p: 1, c: 4, f: 0, fib: 1, servingGrams: 150 },
  { name: '黄瓜', category: '蔬果', kcal: 15, p: 1, c: 4, f: 0, fib: 1, servingGrams: 150 },
  { name: '花生', category: '蔬果', kcal: 567, p: 26, c: 16, f: 49, fib: 9, servingGrams: 20 },
  { name: '核桃', category: '蔬果', kcal: 654, p: 15, c: 14, f: 65, fib: 7, servingGrams: 20 },
  { name: '蛋炒饭', category: '成品', kcal: 168, p: 5, c: 24, f: 6, fib: 1, servingGrams: 250 },
  { name: '饺子', category: '成品', kcal: 240, p: 9, c: 30, f: 9, fib: 2, servingGrams: 200 },
  { name: '包子', category: '成品', kcal: 227, p: 7, c: 36, f: 6, fib: 2, servingGrams: 150 },
  { name: '牛肉面', category: '成品', kcal: 110, p: 6, c: 15, f: 3, fib: 1, servingGrams: 400 },
  { name: '拿铁', category: '成品', kcal: 47, p: 3, c: 5, f: 2, fib: 0, servingGrams: 300 },
  { name: '可乐', category: '成品', kcal: 43, p: 0, c: 11, f: 0, fib: 0, servingGrams: 330 },
  { name: '啤酒', category: '成品', kcal: 43, p: 0, c: 4, f: 0, fib: 0, servingGrams: 500 },
  { name: '橄榄油', category: '成品', kcal: 884, p: 0, c: 0, f: 100, fib: 0, servingGrams: 10 },
];

export const builtinFoodId = (name: string) => `builtin:${name}`;
