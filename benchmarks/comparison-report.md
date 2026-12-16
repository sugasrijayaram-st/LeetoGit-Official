# LeetoGit — Submission Detection Benchmark

## Experiment 001

**Objective:** Improve submission ID detection correctness and request validation.

**Upstream project:** LeetHub 3.0

**Baseline version:** 0.0.16

**Baseline commit:** `5a98f8f41c8e7248304fcd6da1f8f1ab67dccc58`

**Testing environment:** Windows, Node.js v24.19.0

**Testing method:** Simulated browser requests using Node.js test runner.

## Results

| Metric              |   Baseline |   Improved |
| ------------------- | ---------: | ---------: |
| Total test cases    |          7 |          7 |
| Passed tests        |          5 |          7 |
| Failed tests        |          2 |          0 |
| Test pass rate      |     71.43% |       100% |
| Test execution time | 132.404 ms | 146.587 ms |

## Measured Improvements

- Absolute pass-rate improvement: 28.57 percentage points.
- Relative pass-rate improvement: 40%.
- Test failure reduction: 100%.

## Engineering Contributions

1. Added XMLHttpRequest submission detection.
2. Implemented origin, HTTP method and endpoint validation.
3. Introduced automated regression testing.

## Reproduction

Run:

`node --test tests/detection.test.js`

## Limitations

The benchmark contains seven simulated test scenarios. Results measure submission detection test correctness, not overall real-world synchronization reliability.

The improved test run took longer than the baseline run. No latency improvement has been established.

Live browser testing, code integrity verification, expanded regression testing and end-to-end GitHub synchronization benchmarking remain pending.

## Conclusion

The improved implementation passed all seven existing benchmark cases and resolved both observed baseline test failures.
