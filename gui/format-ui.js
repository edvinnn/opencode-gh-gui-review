// Shared UI building blocks for the render modules: badges, avatars, path helpers,
// status colors/icons/verbs, relative/absolute time labels and the error card.

/** @typedef {import("./types").PrSummary} PrSummary */
/** @typedef {import("./types").PrError} PrError */

const ui = require("@opencode/ui");
const format = require("./format");

const AVATAR_COLORS = /** @type {Color[]} */ ([
    "avatar-blue",
    "avatar-cyan",
    "avatar-green",
    "avatar-orange",
    "avatar-pink",
    "avatar-purple",
    "avatar-red",
    "avatar-yellow",
]);

/**
 * @param {string} text
 * @param {UiBadgeProps["variant"]} [tone]
 * @param {IconName} [icon]
 * @returns {UiNode}
 */
function badge(text, tone, icon) {
    /** @type {UiBadgeProps} */
    const props = { text };
    if (tone) props.variant = tone;
    if (icon) props.icon = icon;
    return ui.badge(props);
}

/** @param {unknown} name @param {number} size @returns {UiNode} */
function avatar(name, size) {
    const value = String(name || "ghost");
    let hash = 0;
    for (let index = 0; index < value.length; index++) hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    const fill = AVATAR_COLORS[hash % AVATAR_COLORS.length];
    return ui.box({ w: size, h: size, radius: size / 2, fill, center: true }, [
        ui.text(format.initials(value), { size: 10, weight: "semibold", color: "avatar-text" }),
    ]);
}

/** @param {string} path @returns {string} */
function basename(path) {
    const index = path.lastIndexOf("/");
    return index === -1 ? path : path.slice(index + 1);
}

/** @param {string} path @returns {string} */
function dirname(path) {
    const index = path.lastIndexOf("/");
    return index === -1 ? "" : path.slice(0, index);
}

/** @param {string | null | undefined} value @returns {SemanticToken} */
function checkColor(value) {
    switch (value) {
        case "success":
            return "status-success";
        case "failure":
            return "status-danger";
        case "pending":
            return "status-warning";
        default:
            return "text-weak";
    }
}

/** @param {string | null | undefined} value @returns {"success" | "danger" | "warning" | undefined} */
function checkTone(value) {
    switch (value) {
        case "success":
            return "success";
        case "failure":
            return "danger";
        case "pending":
            return "warning";
        default:
            return undefined;
    }
}

/** @param {string | null | undefined} status @returns {SemanticToken} */
function fileStatusColor(status) {
    switch (status) {
        case "added":
            return "status-success";
        case "removed":
            return "status-danger";
        case "renamed":
        case "copied":
            return "status-info";
        default:
            return "text-weak";
    }
}

/** @param {string | null | undefined} stateValue @returns {SemanticToken} */
function reviewColor(stateValue) {
    switch (stateValue) {
        case "APPROVED":
            return "status-success";
        case "CHANGES_REQUESTED":
            return "status-danger";
        default:
            return "text-weak";
    }
}

/** @param {string | null | undefined} stateValue @returns {IconName} */
function reviewIcon(stateValue) {
    switch (stateValue) {
        case "APPROVED":
            return "circle-check";
        case "CHANGES_REQUESTED":
            return "circle-x";
        case "COMMENTED":
            return "comment";
        default:
            return "clock";
    }
}

/** @param {string | null | undefined} stateValue @returns {string} */
function reviewVerb(stateValue) {
    switch (stateValue) {
        case "APPROVED":
            return "approved these changes";
        case "CHANGES_REQUESTED":
            return "requested changes";
        case "COMMENTED":
            return "reviewed";
        case "DISMISSED":
            return "had their review dismissed";
        default:
            return "submitted a review";
    }
}

/** @param {string | null | undefined} stateValue @returns {SemanticToken} */
function reviewerColor(stateValue) {
    switch (stateValue) {
        case "approved":
            return "status-success";
        case "changes_requested":
            return "status-danger";
        case "requested":
            return "status-warning";
        default:
            return "text-weak";
    }
}

/** @param {string | null | undefined} stateValue @returns {IconName} */
function reviewerIcon(stateValue) {
    switch (stateValue) {
        case "approved":
            return "circle-check";
        case "changes_requested":
            return "circle-x";
        case "requested":
            return "clock";
        default:
            return "comment";
    }
}

/** @param {PrSummary} pr @returns {"success" | "accent" | "danger" | undefined} */
function prStateTone(pr) {
    if (pr.isDraft) return undefined;
    if (pr.state === "open") return "success";
    if (pr.state === "merged") return "accent";
    return "danger";
}

/**
 * Time labels read the host clock and locale services, so the render modules share
 * one formatter instead of each reaching for the services themselves.
 * @param {{
 *   System: { Now(): number },
 *   I18n: { RelativeTime(amount: number, unit: TimeUnit): string, Date(ms: number, style: "dateTime"): string }
 * }} options
 */
function createTimeFormatter(options) {
    const System = options.System;
    const I18n = options.I18n;

    /** @param {string | null | undefined} value @returns {string} */
    function relativeTime(value) {
        if (!value) return "";
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) return "";
        const diff = ms - System.Now();
        const future = diff > 0;
        const abs = Math.abs(diff);
        /** @type {TimeUnit} */
        let unit = "second";
        let unitMs = 1000;
        if (abs >= 365 * 24 * 60 * 60 * 1000) {
            unit = "year";
            unitMs = 365 * 24 * 60 * 60 * 1000;
        } else if (abs >= 30 * 24 * 60 * 60 * 1000) {
            unit = "month";
            unitMs = 30 * 24 * 60 * 60 * 1000;
        } else if (abs >= 24 * 60 * 60 * 1000) {
            unit = "day";
            unitMs = 24 * 60 * 60 * 1000;
        } else if (abs >= 60 * 60 * 1000) {
            unit = "hour";
            unitMs = 60 * 60 * 1000;
        } else if (abs >= 60 * 1000) {
            unit = "minute";
            unitMs = 60 * 1000;
        }
        const amount = Math.max(1, Math.round(abs / unitMs));
        return I18n.RelativeTime(future ? amount : -amount, unit);
    }

    /** @param {string | null | undefined} value @returns {string} */
    function absoluteTime(value) {
        if (!value) return "";
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) return "";
        return I18n.Date(ms, "dateTime");
    }

    return { relativeTime, absoluteTime };
}

/** @param {View} view @param {PrError} error @param {() => void} onRetry @returns {UiNode} */
function renderErrorBlock(view, error, onRetry) {
    const children = [
        ui.row({ w: "full", gap: 6, align: "center" }, [
            ui.icon("circle-exclamation", { size: 16, color: "status-danger" }),
            ui.text(error.message, { size: 12, color: "text-strong", wrap: true, grow: 1 }),
        ]),
    ];
    if (error.hint) children.push(ui.text(error.hint, { size: 12, color: "text-weak", wrap: true }));
    children.push(
        ui.row({ w: "full" }, [
            ui.button({
                text: "Retry",
                icon: "refresh",
                size: "small",
                variant: "neutral",
                onPress: view.Handler(onRetry),
            }),
        ]),
    );
    return ui.col(
        {
            key: "ghr-error-card",
            w: "full",
            fill: "surface-1",
            border: "border-weak",
            borderWidth: 1,
            radius: 6,
            pad: 10,
            gap: 6,
        },
        children,
    );
}

module.exports = {
    AVATAR_COLORS,
    badge,
    avatar,
    basename,
    dirname,
    checkColor,
    checkTone,
    fileStatusColor,
    reviewColor,
    reviewIcon,
    reviewVerb,
    reviewerColor,
    reviewerIcon,
    prStateTone,
    createTimeFormatter,
    renderErrorBlock,
};
