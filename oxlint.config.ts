export default {
  options: {
    typeAware: true,
    typeCheck: true,
  },
  categories: {
    correctness: 'error',
    suspicious: 'error',
    perf: 'error',
  },
  ignorePatterns: ['dist/**', 'node_modules/**', '.verify/**', '.playwright-cli/**'],
};
