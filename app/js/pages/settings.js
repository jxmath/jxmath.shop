import { bootPage } from "./boot.js";
import { settings, THEMES, SEARCH_ENGINES, DEFAULTS } from "../lib/settings.js";
import { proxy } from "../lib/proxy.js";
import { SOURCES } from "../lib/games.js";
import { CLOAKS, activeCloakType, cloakFor, cloakIconSrc, customCloak } from "../lib/cloaks.js";
import { remove, write, writeString } from "../lib/store.js";
import { history } from "../lib/history.js";
import { confirmDialog, toast } from "../lib/ui.js";
import { icon } from "../lib/icons.js";
import { setTokens } from "../lib/theme.js";
import { openThemeEditor } from "./themeEditor.js";
import { launchBlank, comboOf } from "../shell/cloak.js";

bootPage();

const MAX_CUSTOM_THEMES = 8;

const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
};

function row(title, description, control, { stack = false } = {}) {
    const wrap = el("div", { className: stack ? "row stack" : "row" });
    wrap.append(el("div", {}, el("h3", { textContent: title }), el("p", { textContent: description })));
    if (control) wrap.append(control);
    return wrap;
}

/** A switch for a setting. `on` and `off` are the values stored for each position (booleans by default). */
function toggle(key, on = true, off = false) {
    const node = el("button", { className: "switch", role: "switch" });
    node.setAttribute("aria-label", key);
    const draw = () => node.setAttribute("aria-checked", settings.get(key) === on);
    node.addEventListener("click", () => {
        settings.set(key, settings.get(key) === on ? off : on);
        draw();
    });
    draw();
    return node;
}

function field(label, input) {
    return el("div", {}, el("label", { textContent: label, htmlFor: input.id }), input);
}

const input = (id, props = {}) => el("input", { id, className: "input", autocomplete: "off", spellcheck: false, ...props });
const button = (text, onClick, kind = "") => { const b = el("button", { className: `btn ${kind}`.trim(), textContent: text }); b.addEventListener("click", onClick); return b; };

// ---------- appearance ----------

function appearance() {
    const swatches = el("div", { className: "swatches" });

    function swatch({ id, label, tokens, custom }) {
        const wrap = el("div", { className: "swatch-wrap" });
        const pick = el("button", { className: "swatch", ariaLabel: `${label} theme` });
        pick.dataset.theme = id;
        const preview = el("span", { className: "preview" });
        preview.innerHTML = "<i></i><b></b>";
        if (tokens) setTokens(preview, tokens);
        else preview.dataset.theme = id;
        pick.append(preview, el("span", { className: "label", textContent: label }));
        pick.addEventListener("click", () => settings.set("theme", id));
        wrap.append(pick);
        if (custom) wrap.append(swatchTools(custom));
        return wrap;
    }

    function swatchTools(custom) {
        const tools = el("div", { className: "swatch-tools" });
        tools.innerHTML = `<button aria-label="edit ${custom.name}">${icon("edit")}</button><button aria-label="delete ${custom.name}">${icon("trash")}</button>`;
        tools.children[0].addEventListener("click", () => openThemeEditor({ theme: custom, onSave: saveCustom }));
        tools.children[1].addEventListener("click", () => confirmDialog({
            title: `delete "${custom.name}"?`,
            message: "this theme will be removed from this device.",
            confirm: "delete",
            danger: true,
            onConfirm: () => {
                settings.set("customThemes", settings.get("customThemes").filter((theme) => theme.id !== custom.id));
                if (settings.get("theme") === `custom:${custom.id}`) settings.set("theme", DEFAULTS.theme);
            },
        }));
        return tools;
    }

    function saveCustom(theme) {
        const others = settings.get("customThemes").filter((existing) => existing.id !== theme.id);
        settings.set("customThemes", [...others, theme]);
        settings.set("theme", `custom:${theme.id}`);
    }

    function render() {
        const { theme, customThemes } = settings.all();
        const nodes = [
            ...THEMES.map((id) => swatch({ id, label: id })),
            ...customThemes.map((custom) => swatch({ id: `custom:${custom.id}`, label: custom.name, tokens: custom.tokens, custom })),
        ];
        if (customThemes.length < MAX_CUSTOM_THEMES) {
            const create = el("button", { className: "swatch swatch-new", textContent: "+ create theme" });
            create.addEventListener("click", () => openThemeEditor({ onSave: saveCustom }));
            nodes.push(create);
        }
        swatches.replaceChildren(...nodes);
        for (const node of swatches.querySelectorAll(".swatch[data-theme]")) node.classList.toggle("active", node.dataset.theme === theme);
    }
    settings.watch(render);
    render();

    const engine = el("select", { className: "input", ariaLabel: "search engine" });
    engine.style.width = "180px";
    for (const [id, { name }] of Object.entries(SEARCH_ENGINES)) engine.append(new Option(name, id));
    engine.value = settings.get("searchEngine");
    engine.addEventListener("change", () => settings.set("searchEngine", engine.value));

    return [
        row("theme", "Pick one or make your own. It applies to the whole browser right away and is remembered on this device.", swatches, { stack: true }),
        row("particles", "Soft flakes that drift down behind internal pages.", toggle("stars")),
        row("custom cursor", "Swap the default pointer for a custom one.", toggle("cursor")),
        row("home message", "The line of text under the title on the home page.", toggle("messages")),
        row("reduce motion", "Turns off twinkling and the search light movement.", toggle("motion", "reduced", "full")),
        row("search engine", "Used when you type something that isn't a web address.", engine),
    ];
}

// ---------- browser ----------

function browserSection() {
    return [
        row("search suggestions", "Show suggestions under the address bar and home search as you type.", toggle("suggestions")),
        row("restore tabs", "Reopen the tabs you had open the next time you start.", toggle("restoreTabs")),
        row("clear browsing history", "Removes every page from history on this device.", button("clear history", () => { history.clear(); toast("history cleared"); }, "danger")),
        row("reset bookmarks", "Brings back the default bookmarks.", button("reset", () => { remove("bookmarks"); toast("bookmarks reset"); })),
        row("reset all settings", "Puts every setting back to its default.", button("reset settings", () => { write("settings", DEFAULTS); location.reload(); }, "danger")),
    ];
}

// ---------- cloak ----------

function cloakSection() {
    const preview = el("div", { className: "preview-tab" });
    const previewIcon = el("img", { alt: "" });
    const previewTitle = el("span");
    preview.append(previewIcon, previewTitle);
    const chips = el("div", { className: "chips" });
    const search = input("cloak-search", { placeholder: "search presets" });

    const paint = () => {
        const type = activeCloakType();
        const cloak = cloakFor(type);
        previewTitle.textContent = cloak.title;
        previewIcon.hidden = !cloak.icon;
        previewIcon.src = cloakIconSrc(cloak.icon);
        [...chips.children].forEach((chip) => chip.classList?.toggle("active", chip.dataset.type === type));
    };
    const buildChips = () => {
        const query = search.value.trim().toLowerCase();
        const nodes = Object.entries(CLOAKS)
            .filter(([, cloak]) => !query || cloak.label.toLowerCase().includes(query) || cloak.title.toLowerCase().includes(query))
            .map(([type, cloak]) => {
                const chip = el("button", { className: "chip" });
                chip.dataset.type = type;
                if (cloak.icon) chip.append(el("img", { src: cloakIconSrc(cloak.icon), alt: "", loading: "lazy" }));
                chip.append(el("span", { textContent: cloak.label }));
                chip.addEventListener("click", () => { writeString("tabCloak", type); paint(); });
                return chip;
            });
        chips.replaceChildren(...(nodes.length ? nodes : [el("p", { textContent: "no presets match that" })]));
        paint();
    };
    search.addEventListener("input", buildChips);

    const saved = customCloak();
    const title = input("custom-title", { placeholder: "Period 3 notes", value: saved.title });
    const iconInput = input("custom-icon", { placeholder: "https://... or upload one", value: saved.icon.startsWith("data:") ? "" : saved.icon });
    const file = el("input", { type: "file", accept: "image/*", hidden: true });
    let uploaded = saved.icon.startsWith("data:") ? saved.icon : "";
    file.addEventListener("change", async () => {
        const [image] = file.files;
        if (!image) return;
        uploaded = await new Promise((resolve) => {
            const url = URL.createObjectURL(image);
            const picture = new Image();
            picture.onload = () => {
                const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
                canvas.getContext("2d").drawImage(picture, 0, 0, 64, 64);
                URL.revokeObjectURL(url);
                resolve(canvas.toDataURL("image/png"));
            };
            picture.onerror = () => resolve("");
            picture.src = url;
        });
        iconInput.value = "";
        iconInput.placeholder = uploaded ? `using ${image.name}` : "couldn't read that image";
    });
    const customFields = el("div", { className: "fields" }, field("custom title", title), field("custom icon (image link)", iconInput),
        el("div", { className: "actions" }, button("upload icon", () => file.click()), file,
            button("apply custom", () => {
                write("customCloak", { title: title.value.trim() || "Untitled", icon: iconInput.value.trim() || uploaded });
                writeString("tabCloak", "custom");
                paint();
            }, "primary")));

    const panicKey = input("panic-key", { className: "input key-input", placeholder: "click, then press a key combo", readOnly: true, value: settings.get("panicKey") });
    panicKey.addEventListener("focus", () => { panicKey.classList.add("listening"); panicKey.value = ""; });
    panicKey.addEventListener("blur", () => { panicKey.classList.remove("listening"); panicKey.value = settings.get("panicKey"); panicKey.placeholder = "click, then press a key combo"; });
    panicKey.addEventListener("keydown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (/^(Control|Alt|Shift|Meta)$/.test(event.key)) return;
        const safe = event.ctrlKey || event.altKey || event.metaKey || /^F\d{1,2}$/.test(event.code) || event.code === "Backquote" || event.code === "Escape";
        if (!safe) { panicKey.value = ""; panicKey.placeholder = "add ctrl or alt, or use an F-key"; return; }
        settings.set("panicKey", comboOf(event));
        panicKey.blur();
    });
    const panicUrl = input("panic-url", { placeholder: DEFAULTS.panicUrl, value: settings.get("panicUrl") });
    const panicFields = el("div", { className: "fields" }, field("shortcut", panicKey), field("go to", panicUrl),
        el("div", { className: "actions" }, button("clear key", () => { settings.set("panicKey", ""); panicKey.value = ""; }),
            button("save link", () => {
                const text = panicUrl.value.trim();
                const url = !text ? DEFAULTS.panicUrl : /^https?:\/\//i.test(text) ? text : `https://${text}`;
                settings.set("panicUrl", url);
                panicUrl.value = url;
                toast("panic link saved");
            }, "primary")));

    buildChips();
    return [
        row("tab cloak", "Change the title and icon of this browser tab. Pick a preset or make your own.", el("div", { className: "stack-body" }, preview, search, chips, customFields), { stack: true }),
        row("about:blank cloak", "Opens JXMath inside a blank tab so the address stays hidden. The new tab uses your cloak.", button("open cloak", launchBlank, "primary")),
        row("auto-launch", "On your first click, opens the cloak in a new tab and sends this one to your panic link. Needs popups allowed.", toggle("autoBlank")),
        row("panic key", "A shortcut that jumps this tab to another page instantly. Use ctrl or alt, or an F-key.", panicFields, { stack: true }),
        row("anti-close", "Asks you to confirm before this tab can be closed.", toggle("antiClose")),
    ];
}

// ---------- games and proxy ----------

function proxySection() {
    const servers = proxy.servers;
    const list = el("ul", { className: "servers" });
    const address = input("server-address", { placeholder: "wss://your-server.example/" });

    function render() {
        const current = servers.current();
        list.replaceChildren(...servers.list().map((url) => {
            const result = servers.status.get(url);
            const note = url === current ? "in use" : result?.ok ? `${result.ms}ms` : result?.error ?? "";
            const remove = el("button", { className: "server-remove", ariaLabel: `remove ${url}`, innerHTML: icon("close") });
            remove.addEventListener("click", () => servers.setList(servers.list().filter((other) => other !== url)));
            return el("li", { className: "server" },
                el("span", { className: `dot ${result ? (result.ok ? "up" : "down") : ""}` }),
                el("span", { className: "server-url", textContent: url }),
                el("span", { className: "hint", textContent: note }),
                remove);
        }));
    }
    window.addEventListener("pagehide", servers.subscribe(render));
    render();

    const add = () => {
        const url = address.value.trim();
        if (!/^wss?:\/\/\S+$/i.test(url)) return toast("enter a server address starting with wss://");
        if (!servers.list().includes(url)) servers.setList([...servers.list(), url]);
        address.value = "";
        servers.probe(url);
    };
    address.addEventListener("keydown", (event) => { if (event.key === "Enter") add(); });

    const controls = el("div", { className: "actions" },
        button("add server", add, "primary"),
        button("test all", () => Promise.all(servers.list().map((url) => servers.probe(url)))),
        button("use defaults", () => { servers.setList([]); toast("default servers restored"); }));

    return [
        row("game names", "Show the name when you hover over a cover.", toggle("overlay")),
        row("detection noise", "Lays a noise layer over game screens to dodge AI-based detection. Results vary.", toggle("noise")),
        row("proxy servers", "JXMath connects to the fastest server that answers and switches to the next one on its own if it drops. Changes apply the next time the browser starts.", el("div", { className: "stack-body" }, list, el("div", { className: "fields" }, field("add a wisp server", address), controls)), { stack: true }),
    ];
}

// ---------- credits ----------

function creditsSection() {
    const support = [
        { label: "oneko", note: "cat sprite", href: "https://github.com/adryd325/oneko.js" },
        { label: "widgetbot", note: "chat embed", href: "https://widgetbot.io/" },
        { label: "mercury workshop", note: "scramjet and epoxy proxy", href: "https://github.com/mercuryworkshop/" },
    ];
    const entries = [...SOURCES.map((s) => ({ label: s.key, note: "game source", href: s.href })), ...support];
    const list = el("div", { className: "credits" }, ...entries.map((entry) => {
        const link = el("a", { href: entry.href, target: "_blank", rel: "noopener noreferrer" }, el("h3", { textContent: entry.label }), el("p", { textContent: entry.note }));
        return link;
    }));
    const owner = el("p", { className: "hint" }, "Developed by taz (");
    owner.append(el("a", { href: "https://github.com/jaxsonbunch", target: "_blank", rel: "noopener noreferrer", textContent: "github.com/jaxsonbunch" }), ")");
    return [list, owner];
}

const SECTIONS = [
    ["appearance", appearance], ["browser", browserSection], ["cloak", cloakSection],
    ["games and proxy", proxySection], ["credits", creditsSection],
];

const side = document.getElementById("side");
const holder = document.getElementById("sections");
const sections = new Map();

function show(id) {
    for (const [name, node] of sections) {
        const on = name === id;
        node.hidden = !on;
        if (on) { node.classList.remove("enter"); void node.offsetWidth; node.classList.add("enter"); }
    }
    for (const link of side.children) link.classList.toggle("current", link.dataset.id === id);
    window.history.replaceState(null, "", `#${id}`);
}

for (const [name, build] of SECTIONS) {
    const id = name.replace(/\W+/g, "-");
    const section = el("section", { id, hidden: true });
    section.append(el("h2", { textContent: name }), ...build());
    sections.set(id, section);
    holder.append(section);
    const link = el("button", { textContent: name, className: "side-link" });
    link.dataset.id = id;
    link.addEventListener("click", () => show(id));
    side.append(link);
}
show(sections.has(location.hash.slice(1)) ? location.hash.slice(1) : sections.keys().next().value);
