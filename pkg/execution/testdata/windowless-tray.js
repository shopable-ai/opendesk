// Report readiness on the next turn so the runner has checked entry completion.
setTimeout(() => __opendeskInspectorResult(JSON.stringify("ready")), 0);

automation.app.onAction(event => {
  if (event.id === "quit") return automation.app.quit();
  __opendeskInspectorResult(JSON.stringify(event));
});
