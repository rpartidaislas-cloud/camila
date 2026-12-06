// Preserve the existing browser-check command while exercising the current
// dashboard hierarchy, role access, PWA layout and refresh behavior.
require('./smyl-home-dashboard-browser.cjs').run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
