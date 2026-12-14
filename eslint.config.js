import stylistic from "@stylistic/eslint-plugin";
import ts from "typescript-eslint";

export default [
  {
    files: ["web/**/*.{js,ts}"],
    ignores: ["**/*.test.js"],
    languageOptions: {
      parser: ts.parser,
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": ts.plugin, "@stylistic": stylistic },
    rules: {
      curly: ["error", "all"],
      complexity: ["error", 15],
      "max-statements": ["error", 40],
      "@stylistic/max-statements-per-line": ["error", { max: 1 }],
      "@typescript-eslint/no-floating-promises": [
        "error",
        { ignoreVoid: false },
      ],
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "no-warning-comments": [
        "error",
        {
          terms: ["@type {any}", "@returns {any}", "@ts-nocheck"],
          location: "anywhere",
        },
      ],
    },
  },
];
