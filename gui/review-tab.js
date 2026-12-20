// Copy for the action that opens the built-in Review tab.
//
// The built-in Review plugin's `review.changes` contract exposes read/focus/open methods
// but no scope setter. The Review tab opens on its Git changes (uncommitted) scope by
// default, so label the action and explain the scope instead of implying it shows the
// committed PR diff.

const REVIEW_TAB_LABEL = "Open local changes";
const REVIEW_TAB_HELP =
    "Open the built-in Review tab on local Git changes. Switch its scope there for branch changes, or use this panel's Files tab for the PR diff.";
const REVIEW_TAB_HINT_TITLE = "Opened local changes in Review";
const REVIEW_TAB_HINT_BODY =
    "The built-in Review tab shows Git changes by default. Switch its scope there for branch changes, or use this panel's Files tab for the PR diff.";

module.exports = {
    REVIEW_TAB_LABEL,
    REVIEW_TAB_HELP,
    REVIEW_TAB_HINT_TITLE,
    REVIEW_TAB_HINT_BODY,
};
