// Copy for the action that opens the built-in Review tab.
//
// The built-in Review plugin's `review.changes` contract exposes read/focus/open methods
// but no scope setter. The Review tab opens on its Git changes (uncommitted) scope by
// default, so the help text and one-time hint explain the scope and how to view branch
// changes.

const REVIEW_TAB_LABEL = "Open in Review tab";
const REVIEW_TAB_HELP =
    "Open the built-in Review tab to instead post comments to the agent in this session instead of comments to the PR.";
const REVIEW_TAB_HINT_TITLE = "Opened built-in Review tab";
const REVIEW_TAB_HINT_BODY =
    "The built-in Review tab shows Git changes by default. Switch its scope to branch changes to view the PR diff in this view.";

module.exports = {
    REVIEW_TAB_LABEL,
    REVIEW_TAB_HELP,
    REVIEW_TAB_HINT_TITLE,
    REVIEW_TAB_HINT_BODY,
};
