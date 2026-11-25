const globals = require("globals");

module.exports = [
    {
        ignores: [
            "**/node_modules/**",
            "**/backend/**",
            "**/dist/**",
            "**/coverage/**"
        ]
    },
    {
        files: ["src/**/*.js", "tests/**/*.js"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "commonjs",
            globals: {
                ...globals.node
            }
        },
        rules: {
            "no-unused-vars": ["error", { "argsIgnorePattern": "^_" }],
            "no-undef": "error",
            "semi": ["error", "always"],
            "quotes": ["error", "double"]
        }
    }
];