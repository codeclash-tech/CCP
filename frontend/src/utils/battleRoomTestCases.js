const MAX_TEST_CASES = 50;

function toParameterText(value) {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function parseParameterTestCasesJson(raw, params, existingCount = 0) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TypeError("Enter valid JSON before importing test cases.");
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new TypeError("The JSON must be a non-empty array of test cases.");
  }
  if (existingCount + parsed.length > MAX_TEST_CASES) {
    throw new RangeError(`A question can have at most ${MAX_TEST_CASES} test cases.`);
  }

  const parameterNames = new Set(params.map((param) => param.name));
  return parsed.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new TypeError(`Test case ${index + 1} must be a JSON object.`);
    }

    const values = item.parameterValues ?? item;
    if (!values || typeof values !== "object" || Array.isArray(values)) {
      throw new TypeError(`Test case ${index + 1} needs a parameterValues object.`);
    }

    const extraParameter = Object.keys(values).find(
      (key) => !parameterNames.has(key),
    );
    if (extraParameter) {
      throw new TypeError(
        `Test case ${index + 1} has an unknown parameter "${extraParameter}".`,
      );
    }

    const parameterValues = {};
    for (const param of params) {
      const value = values[param.name];
      if (
        value === undefined ||
        value === null ||
        (typeof value === "string" && value.trim() === "")
      ) {
        throw new TypeError(
          `Test case ${index + 1} is missing a value for "${param.name}".`,
        );
      }
      parameterValues[param.name] = toParameterText(value);
    }

    if (
      item.description !== undefined &&
      typeof item.description !== "string"
    ) {
      throw new TypeError(`Test case ${index + 1} description must be text.`);
    }
    if (item.isHidden !== undefined && typeof item.isHidden !== "boolean") {
      throw new TypeError(`Test case ${index + 1} isHidden must be true or false.`);
    }

    return {
      parameterValues,
      expectedOutput: "",
      description: item.description || "",
      isHidden: item.isHidden || false,
    };
  });
}

export function createParameterTestCasesJsonSample(params) {
  const sampleValues = Object.fromEntries(
    params.map(({ name, type }) => {
      const normalizedType = String(type || "").toLowerCase();
      const value =
        normalizedType.endsWith("[]") || normalizedType.startsWith("list<")
          || ["listnode", "treenode"].includes(normalizedType)
          ? [1, 2, 3]
          : normalizedType === "string" || normalizedType === "char"
            ? "example"
            : normalizedType === "boolean"
              ? true
              : normalizedType === "double" || normalizedType === "float"
                ? 1.5
                : 1;
      return [name, value];
    }),
  );
  return JSON.stringify(
    [
      {
        parameterValues: sampleValues,
        description: "Visible example",
        isHidden: false,
      },
    ],
    null,
    2,
  );
}
