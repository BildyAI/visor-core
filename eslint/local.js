const maxLines = {
  meta: {
    type: "suggestion",
    schema: [{ type: "integer", minimum: 1 }],
    messages: { limit: "В файле {{count}} строк кода без импортов, допустимо {{max}}." },
  },
  create(context) {
    const [max = 120] = context.options;

    return {
      Program(program) {
        const lines = new Set();
        for (const statement of program.body) {
          if (statement.type !== "ImportDeclaration") {
            for (const { loc } of context.sourceCode.getTokens(statement)) {
              for (let line = loc.start.line; line <= loc.end.line; line += 1) {
                lines.add(line);
              }
            }
          }
        }
        if (lines.size > max) {
          context.report({ node: program, messageId: "limit", data: { count: lines.size, max } });
        }
      },
    };
  },
};

const noUnhandledError = {
  meta: {
    type: "problem",
    schema: [],
    messages: { discarded: "Вызов может вернуть Error. Обработайте результат или передайте его вызывающему коду." },
  },
  create(context) {
    const { parserServices } = context.sourceCode;
    const checker = parserServices.program.getTypeChecker();

    return {
      ExpressionStatement({ expression }) {
        let call = expression;
        while (call.type === "AwaitExpression" || call.type === "ChainExpression"
          || (call.type === "UnaryExpression" && call.operator === "void")) {
          call = call.type === "ChainExpression" ? call.expression : call.argument;
        }
        if (call.type === "CallExpression") {
          const type = parserServices.getTypeAtLocation(call);
          const result = checker.getAwaitedType(type) ?? type;
          const variants = result.isUnion() ? result.types : [result];
          if (variants.some((variant) => ["name", "message", "stack"].every((key) => variant.getProperty(key)))) {
            context.report({ node: call, messageId: "discarded" });
          }
        }
      },
    };
  },
};

export default {
  rules: {
    "max-lines-except-imports": maxLines,
    "no-unhandled-error": noUnhandledError,
  },
};
