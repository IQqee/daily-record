import "./ts-runtime.mjs";

const testFiles = [
  "../src/core/date.test.ts",
  "../src/core/colors.test.ts",
  "../src/core/domain.test.ts",
  "../src/core/backup.test.ts",
];

for (const file of testFiles) {
  await import(file);
}
