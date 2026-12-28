async function check(p) {
  return p.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
    return results.violations.map((v) => ({
      id: v.id,
      help: v.help,
      impact: v.impact,
      count: v.nodes.length,
      items: v.nodes.slice(0, 8).map((n) => ({ target: n.target, why: n.failureSummary })),
    }));
  });
}
module.exports = { check };
