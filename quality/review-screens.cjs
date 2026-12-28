// Pass --desktop to the review-time and time-links suites for keyboard and
// pointer testing from laptop size through the wide TV and monitor layouts.
const desktop = process.argv.includes("--desktop");
const desktopSizes = [
  [1366, 768],
  [1920, 1080],
  [1850, 896],
  [2515, 1283],
];
module.exports = { desktop, desktopSizes };
