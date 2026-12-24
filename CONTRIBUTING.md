# Contributing / 贡献指南

Thanks for taking an interest in this small data-quality project. Suggestions and
fixes should improve real reporting workflows, accuracy, accessibility or
maintainability.

## Report an issue

Use the repository's Issues tab. Include Node.js version, operating system,
the exact command, a small **synthetic** CSV that illustrates the problem,
the actual output and the expected output. Do not post business exports,
customer data, identifiers, credentials, or internal URLs. If validation output
contains private information, replace it with fictional text before attaching it.

## Make a code change

1. Fork or branch the repository.
2. Make a focused change; do not combine unrelated styling improvements with logic changes.
3. Add a regression test for corrections. Continue to support the original command and exit codes.
4. Run `npm test` and the examples in the README. Ensure source files are unchanged by an audit.
5. Open a pull request explaining the user problem, the change, and the verification actually performed.
   Mention untested platforms or known limitations instead of claiming success.

No runtime packages should be added without a clear need. Keep the offline,
read-only design and MIT license. New examples must be synthetic, not real reports.

中文：请提供最小化的虚构复现数据和实际/预期结果，不公开企业数据或真实人员信息。贡献时请保留现有接口、增加回归测试并说明真实测试环境。问题记录及提交须对应实际改进。
