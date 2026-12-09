(function () {
    "use strict";
    var key = "aviate-supply-theme";
    var system = window.matchMedia("(prefers-color-scheme: dark)");
    var preference = new URLSearchParams(window.location.search).get(
        "aviate_theme",
    );
    try {
        if (preference === "light" || preference === "dark")
            localStorage.setItem(key, preference);
        else preference = localStorage.getItem(key);
    } catch {
        /* Login remains available without browser storage. */
    }
    function apply(theme) {
        document.documentElement.dataset.theme = theme;
        var button = document.getElementById("aviate-theme-toggle");
        if (button) {
            button.textContent = theme === "dark" ? "Light mode" : "Dark mode";
            button.setAttribute("aria-pressed", String(theme === "dark"));
        }
    }
    apply(
        preference === "light" || preference === "dark"
            ? preference
            : system.matches
              ? "dark"
              : "light",
    );
    document.addEventListener("DOMContentLoaded", function () {
        var button = document.createElement("button");
        button.id = "aviate-theme-toggle";
        button.type = "button";
        button.setAttribute("aria-label", "Dark mode");
        button.addEventListener("click", function () {
            preference =
                document.documentElement.dataset.theme === "dark"
                    ? "light"
                    : "dark";
            apply(preference);
            try {
                localStorage.setItem(key, preference);
            } catch {
                /* Theme remains selected for this page. */
            }
        });
        document.body.appendChild(button);
        apply(document.documentElement.dataset.theme);
    });
    system.addEventListener("change", function () {
        if (preference !== "light" && preference !== "dark")
            apply(system.matches ? "dark" : "light");
    });
})();
