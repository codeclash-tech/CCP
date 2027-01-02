export function limitRunFeedback(result = {}) {
  const allResults = Array.isArray(result.results) ? result.results : [];
  const firstFailureIndex = allResults.findIndex(
    (testCase) => !["PASSED", "ACCEPTED"].includes(testCase.status),
  );
  const results = firstFailureIndex === -1
    ? allResults
    : allResults.slice(0, firstFailureIndex + 1);
  const passed = results.length
    ? results.filter((testCase) => ["PASSED", "ACCEPTED"].includes(testCase.status)).length
    : Math.max(0, Number(result.passed) || 0);
  const failed = firstFailureIndex === -1
    ? Math.min(1, Math.max(0, Number(result.failed) || 0))
    : 1;
  const firstFailure = firstFailureIndex === -1
    ? null
    : allResults[firstFailureIndex];

  return {
    ...result,
    passed,
    failed,
    output: firstFailure
      ? firstFailure.output ?? ""
      : result.output ?? "",
    error: firstFailure
      ? firstFailure.error ?? ""
      : allResults.length
        ? ""
        : result.error ?? "",
    results,
  };
}
