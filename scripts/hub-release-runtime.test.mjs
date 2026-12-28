import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { HUB_ORIGIN_ROUTES } from "./lib/hub-origin-security.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settings = {
	TAILSCALE_HOST: "synthetic.tailnet.ts.net",
	TAILSCALE_IP: "100.64.0.2",
	WEB_HUB_URL: "wss://synthetic.tailnet.ts.net/ws",
	WEB_WORKSPACES: "synthetic-00000000-0000-4000-8000-000000000001",
};

function execute(script, overrides = {}, args = [], cwd = root) {
	return spawnSync("sh", [join(root, script), ...args], {
		cwd, env: { ...process.env, ...settings, ...overrides }, encoding: "utf8",
	});
}

test("hub release frontend and base images cannot float with upstream tags", () => {
	const dockerfile = readFileSync(join(root, "Dockerfile.hub-release"), "utf8");
	const references = [
		dockerfile.match(/^# syntax=(\S+)$/m)?.[1],
		...[...dockerfile.matchAll(/^FROM (?:--platform=\S+ )?(\S+) AS /gm)].map((match) => match[1]),
	];
	assert.equal(references.length, 4);
	for (const reference of references) {
		assert.match(reference ?? "", /:[\w.-]+@sha256:[a-f0-9]{64}$/);
	}
});

const releaseWorkflow = join(root, ".github/workflows/release-hub.yml");
test("QEMU setup runs an explicitly versioned and digest-pinned privileged image", {
	skip: !existsSync(releaseWorkflow) && ".github/workflows is absent from the isolated review context",
}, () => {
	const workflow = readFileSync(releaseWorkflow, "utf8");
	const qemu = workflow.match(/^ {8}uses: docker\/setup-qemu-action@[^\n]+\n((?: {8,}[^\n]*\n)*)/m)?.[1];
	assert.match(qemu ?? "", /^ {8}with:\n/);
	assert.match(qemu, /^ {10}image: (?:docker\.io\/)?tonistiigi\/binfmt:qemu-v[\w.-]+@sha256:[a-f0-9]{64}$/m);
});

test("web deployment applies the generated headers before every route and on Caddy errors", () => {
	const caddyfile = readFileSync(join(root, "Caddyfile"), "utf8");
	assert.match(caddyfile, /\{\$WEB_SITE\} \{\s+import \/etc\/caddy\/uberblick-csp\.caddy/);
	assert.match(caddyfile, /handle_errors \{\s+import \/etc\/caddy\/uberblick-csp\.caddy\s+header Content-Type "text\/plain; charset=utf-8"/);
	assert.match(caddyfile, /handle \{\s+root \* \/srv\s+try_files \{path\} \/index\.html\s+file_server\s+\}/);
	assert.doesNotMatch(caddyfile, /figma\.com/);
	assert.ok(!caddyfile.includes("Content-Security-Policy-Report-Only"));
	assert.doesNotMatch(caddyfile, /header\s+Content-Security-Policy\s/);
	assert.ok(readFileSync(join(root, "Dockerfile.hub-release"), "utf8").includes(
		"COPY --from=build /out/web/uberblick-csp.caddy /etc/caddy/uberblick-csp.caddy",
	));
});

test("the live origin sweep enumerates every hub and MCP route and Caddy handler", () => {
	for (const file of ["http.ts", "hub-claim.ts", "access-management.ts", "credential-renewal.ts",
		"oauth-authorization.ts", "oauth-token.ts", "oauth-registration.ts"]) {
		const source = readFileSync(join(root, "packages/hub/src", file), "utf8");
		for (const [, path] of source.matchAll(/"(\/(?:auth|oauth)\/[a-z/-]+)"/g)) {
			assert.ok(HUB_ORIGIN_ROUTES.includes(path), `the live security sweep must cover ${path}`);
		}
	}
	const caddyfile = readFileSync(join(root, "Caddyfile"), "utf8");
	for (const [, matcher] of caddyfile.matchAll(/\bhandle (\/[^\s]+) \{/g)) {
		assert.ok(HUB_ORIGIN_ROUTES.some(path => matcher.endsWith("*")
			? path.startsWith(matcher.slice(0, -1)) : path === matcher), `the live security sweep must cover ${matcher}`);
	}
});

test("web serves public runtime configuration uncached ahead of the SPA fallback", () => {
	const caddyfile = readFileSync(join(root, "Caddyfile"), "utf8");
	const configRoute = caddyfile.indexOf("handle /uberblick-config.json");
	assert.ok(configRoute > -1);
	assert.ok(caddyfile.indexOf("try_files {path} /index.html") > configRoute);
	assert.ok(caddyfile.includes('header Cache-Control "no-store"'));
	assert.ok(caddyfile.includes('respond `{"hubUrl":"{$HUB_URL}","workspaces":"{$WORKSPACES}"}`'));
	const compose = readFileSync(join(root, "compose.release.yml"), "utf8");
	// biome-ignore lint/suspicious/noTemplateCurlyInString: literal Compose expression
	assert.ok(compose.includes('WEB_HUB_URL: "${WEB_HUB_URL:-}"'));
	// biome-ignore lint/suspicious/noTemplateCurlyInString: literal Compose expression
	assert.ok(compose.includes('WEB_WORKSPACES: "${WEB_WORKSPACES:-}"'));
	assert.ok(!compose.includes("HUB_AUTH_TOKEN:"));
	assert.doesNotMatch(compose, /^\s*platform:/m, "Compose selects the host platform for both images");
	assert.ok(readFileSync(join(root, "remote.env.example"), "utf8").includes("WEB_WORKSPACES="));
});

test("release wrapper refuses injected document settings before calling Docker", () => {
	const scratch = mkdtempSync(join(process.env.UB_AGENTS_SCRATCH ?? tmpdir(), `hub-injection-${process.env.UB_AGENTS_RUN ?? "test"}-`));
	try {
		writeFileSync(join(scratch, "release.json"), "{}\n");
		for (const [name, value] of Object.entries({
			WEB_HUB_URL: 'wss://ok.example.ts.net/ws","hubUrl":"wss://elsewhere',
			TAILSCALE_HOST: 'ok.example.ts.net","hubUrl":"wss://elsewhere',
		})) {
			const result = spawnSync("/bin/sh", [join(root, "bin/remote-compose.sh"), "config"], {
				cwd: scratch, env: { PATH: scratch, [name]: value }, encoding: "utf8",
			});
			assert.equal(result.status, 1, name);
			assert.ok(result.stderr.includes(`${name} may only contain`), result.stderr);
			assert.equal(result.stdout, "", name);
		}
	} finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("hub image health probe checks its own listener without proxy or DNS settings", async () => {
	let status = 200;
	let requestedPath;
	const server = createServer((request, response) => {
		requestedPath = request.url;
		if (status === null) return;
		response.writeHead(status).end();
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});
	const port = server.address().port;
	const probe = (overrides = {}) => new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [join(root, "hub-healthcheck.mjs")], {
			env: { ...process.env, HUB_HOST: "0.0.0.0", PORT: String(port),
				HTTP_PROXY: "http://unreachable.invalid:1", NODE_USE_ENV_PROXY: "1", ...overrides },
			stdio: "ignore", timeout: 6_000,
		});
		child.once("error", reject);
		child.once("exit", (code) => resolve(code));
	});
	try {
		assert.equal(await probe(), 0);
		assert.equal(requestedPath, "/auth/claim-state");
		assert.equal(await probe({ HUB_HOST: "127.0.0.1" }), 0);
		assert.equal(await probe({ HUB_HOST: "localhost" }), 0);
		assert.equal(await probe({ HUB_HOST: "unreachable.invalid" }), 0);
		status = 503;
		assert.equal(await probe(), 1);
		status = null;
		assert.equal(await probe(), 1);
		await new Promise((resolve) => server.close(resolve));
		assert.equal(await probe(), 1);
	} finally {
		server.close();
	}
});

test("both runtime images declare fast local health checks inherited by existing Compose files", () => {
	const dockerfile = readFileSync(join(root, "Dockerfile.hub-release"), "utf8");
	const stages = dockerfile.split(/^FROM .* AS (?:hub|web)$/m).slice(1);
	assert.equal(stages.length, 2);
	for (const stage of stages) {
		assert.match(stage, /HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3/);
	}
	assert.match(stages[0], /CMD \["node", "\/usr\/local\/bin\/hub-healthcheck\.mjs"\]/);
	assert.match(readFileSync(join(root, "Dockerfile.hub-release.dockerignore"), "utf8"), /^!hub-healthcheck\.mjs$/m);
	assert.match(stages[1], /CMD \["wget", "-q", "-Y", "off", "-T", "4", "-O", "\/dev\/null", "http:\/\/127\.0\.0\.1:2019\/config\/"\]/);
	assert.match(readFileSync(join(root, "Caddyfile"), "utf8"), /admin 127\.0\.0\.1:2019/);
	const compose = readFileSync(join(root, "compose.release.yml"), "utf8");
	assert.doesNotMatch(compose.split("  mcp:")[0], /healthcheck:/, "existing hub service inherits the image check");
	assert.doesNotMatch(compose.split("  caddy:")[1].split("\nvolumes:")[0], /healthcheck:/, "existing caddy service inherits the image check");
	assert.match(compose, /test: \["CMD", "node", "\/usr\/local\/bin\/mcp-healthcheck\.mjs"\]/);
});

test("the shared image copies node-owned mount points with an explicit private socket mode", () => {
	const dockerfile = readFileSync(join(root, "Dockerfile.hub-release"), "utf8");
	assert.match(dockerfile, /COPY --from=build --chown=node:node \/out\/mounts\/data \/data/);
	assert.match(dockerfile, /COPY --from=build --chown=node:node --chmod=0700 \/out\/mounts\/socket \/run\/uberblick-mcp/);
});

test("the shared image entrypoint omits empty public URLs and preserves configured URLs", () => {
	for (const value of [undefined, "", "https://hub.example.com", "invalid-url"]) {
		const result = execute("hub-release-entrypoint.sh", { HUB_PUBLIC_URL: value },
			[process.execPath, "-e", "console.log(JSON.stringify({value:process.env.HUB_PUBLIC_URL}))"]);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout), value ? { value } : {});
	}
});

test("service entrypoints refuse every unsafe document setting before executing their service", () => {
	for (const key of [...Object.keys(settings), "WEB_HOST", "HTTPS_BIND_IP", "LOOPBACK_PORT"]) {
		for (const invalid of ['bad"value', "bad\\value", "bad value", "bad\nvalue", "badévalue"]) {
			const hub = execute("hub-release-entrypoint.sh", { [key]: invalid }, ["sh", "-c", "printf SERVICE_STARTED"]);
			const web = execute("web-release-entrypoint.sh", { [key]: invalid }, ["version"]);
			for (const result of [hub, web]) {
				assert.equal(result.status, 1, `${key} must refuse ${JSON.stringify(invalid)}`);
				assert.ok(result.stderr.includes(key), result.stderr);
				assert.ok(!result.stdout.includes("SERVICE_STARTED"));
				assert.ok(!result.stderr.includes(invalid), "refusal must not print the unsafe value");
			}
		}
	}
});

test("hub startup needs no signing secret and ignores a legacy secret", () => {
	const result = execute("hub-release-entrypoint.sh", { HUB_AUTH_TOKEN: 'unused"legacy-secret' }, ["sh", "-c", "printf SERVICE_STARTED; exit 7"]);
	assert.equal(result.status, 7);
	assert.equal(result.stdout, "SERVICE_STARTED");
});

test("web derives HTTP or HTTPS only from validated settings, ignoring unchecked aliases", () => {
	const scratchRoot = process.env.UB_AGENTS_SCRATCH ?? tmpdir();
	const run = process.env.UB_AGENTS_RUN ?? basename(dirname(scratchRoot));
	const scratch = mkdtempSync(join(scratchRoot, `hub-runtime-${run}-`));
	try {
		for (const file of ["web-release-entrypoint.sh", "remote-settings.sh"]) cpSync(join(root, file), join(scratch, file));
		writeFileSync(join(scratch, "caddy"), '#!/bin/sh\nprintf "%s\\n%s\\n%s\\n" "$WEB_SITE" "$HUB_URL" "$WORKSPACES"\n', { mode: 0o755 });
		for (const [overrides, site, endpoint] of [
			[{}, settings.TAILSCALE_HOST, settings.WEB_HUB_URL],
			[{ WEB_HUB_URL: "" }, settings.TAILSCALE_HOST, `wss://${settings.TAILSCALE_HOST}/ws`],
			[{ TAILSCALE_HOST: "", WEB_HOST: "hub.example.com", WEB_HUB_URL: "" }, "hub.example.com", "wss://hub.example.com/ws"],
			[{ TAILSCALE_HOST: "", TAILSCALE_IP: "", WEB_HUB_URL: "" }, "http://localhost:80, http://127.0.0.1:80", "ws://localhost:8080/ws"],
			[{ TAILSCALE_HOST: "", TAILSCALE_IP: "", WEB_HUB_URL: "", LOOPBACK_PORT: "8123" }, "http://localhost:80, http://127.0.0.1:80", "ws://localhost:8123/ws"],
		]) {
			const result = spawnSync("sh", [join(scratch, "web-release-entrypoint.sh"), "run"], {
				env: { ...process.env, ...settings, ...overrides,
					WEB_SITE: 'unchecked"legacy', HUB_URL: 'unchecked"legacy', WORKSPACES: 'unchecked"legacy', PATH: `${scratch}:${process.env.PATH}` },
				encoding: "utf8",
			});
			assert.equal(result.status, 0, result.stderr);
			assert.equal(result.stdout, `${site}\n${endpoint}\n${settings.WEB_WORKSPACES}\n`);
		}
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
});

test("release defaults to loopback HTTP and HTTPS replaces that publication without changing volumes", () => {
	const compose = readFileSync(join(root, "compose.release.yml"), "utf8");
	assert.match(compose, /^name: uberblick-remote$/m);
	assert.doesNotMatch(compose, /\bbuild:/);
	assert.match(compose, /image: __HUB_IMAGE__/);
	assert.match(compose, /image: __WEB_IMAGE__/);
	assert.deepEqual([...compose.matchAll(/^ {4}ports:$/gm)].map((match) => match[0]), ["    ports:"]);
	assert.match(compose, /"127\.0\.0\.1:\$\{LOOPBACK_PORT:-8080\}:80"/);
	assert.doesNotMatch(compose, /tailscaled\.sock|user:|:\?set TAILSCALE/);
	const https = readFileSync(join(root, "remote.https.yml"), "utf8");
	assert.match(https, /ports: !override/);
	assert.match(https, /\$\{TAILSCALE_IP:-\$\{HTTPS_BIND_IP:-0\.0\.0\.0\}\}:443:443/);
	assert.doesNotMatch(https, /tailscaled\.sock|:80/);
	assert.match(readFileSync(join(root, "remote.tailscale.yml"), "utf8"), /create_host_path: false/);
	for (const volume of ["hub-data", "caddy-data", "caddy-config"]) assert.match(compose, new RegExp(`^  ${volume}:$`, "m"));
});

test("network values refuse unsafe routes before Docker or either service starts", () => {
	const scratch = mkdtempSync(join(process.env.UB_AGENTS_SCRATCH ?? tmpdir(), `hub-network-${process.env.UB_AGENTS_RUN ?? "test"}-`));
	try {
		writeFileSync(join(scratch, "release.json"), "{}\n");
		for (const [key, value] of [
			["WEB_HOST", "localhost"], ["WEB_HOST", "127.0.0.1"], ["WEB_HOST", "hub.local"], ["WEB_HOST", "home.arpa"], ["WEB_HOST", "hub.home.arpa"],
			["WEB_HOST", "hub..example.com"], ["WEB_HOST", "-hub.example.com"], ["WEB_HOST", "hub.example.com."],
			["TAILSCALE_HOST", "hub.internal"], ["TAILSCALE_IP", "0.0.0.0"],
			["HTTPS_BIND_IP", "256.1.2.3"], ["HTTPS_BIND_IP", "127.1"],
			["LOOPBACK_PORT", "0"], ["LOOPBACK_PORT", "65536"], ["LOOPBACK_PORT", "08080"],
			["WEB_HUB_URL", "ws://hub.example.com/ws"],
		]) {
			const overrides = { [key]: value };
			if (key === "WEB_HOST") overrides.TAILSCALE_HOST = "";
			for (const script of ["bin/remote-compose.sh", "hub-release-entrypoint.sh", "web-release-entrypoint.sh"]) {
				const result = execute(script, overrides, ["sh", "-c", "printf SERVICE_STARTED"], scratch);
				assert.equal(result.status, 1, `${script} must refuse ${key}=${value}`);
				assert.ok(result.stderr.includes(key), result.stderr);
				assert.doesNotMatch(result.stdout, /SERVICE_STARTED/);
			}
		}
	} finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("release wrapper chooses routes for new and unchanged legacy env, and enforces host-only Engine floor", () => {
	const scratch = mkdtempSync(join(process.env.UB_AGENTS_SCRATCH ?? tmpdir(), `hub-wrapper-${process.env.UB_AGENTS_RUN ?? "test"}-`));
	try {
		mkdirSync(join(scratch, "bin"));
		cpSync(join(root, "bin/remote-compose.sh"), join(scratch, "bin/remote-compose.sh"));
		cpSync(join(root, "remote-settings.sh"), join(scratch, "remote-settings.sh"));
		writeFileSync(join(scratch, "release.json"), "{}\n");
		writeFileSync(join(scratch, "docker"), `#!/bin/sh
if [ "$1 $2" = "compose version" ]; then printf '%s\\n' "\${TEST_COMPOSE_VERSION:-2.24.4}";
elif [ "$1" = version ]; then printf '%s\\n' "\${TEST_ENGINE_VERSION:-28.0.0}";
else printf '%s\\n' "$@"; fi
`, { mode: 0o755 });
		const run = (overrides = {}, args = ["config"]) => spawnSync("sh", [join(scratch, "bin/remote-compose.sh"), ...args], {
			cwd: scratch, encoding: "utf8", env: { PATH: `${scratch}:${process.env.PATH}`, ...overrides },
		});
		assert.equal(run().stdout, "compose\n-f\ndocker-compose.yml\nconfig\n");
		assert.equal(run({ WEB_HOST: "hub.example.com" }).stdout, "compose\n-f\ndocker-compose.yml\n-f\nremote.https.yml\nconfig\n");
		for (const name of ["TAILSCALE_HOST", "WEB_HOST"]) {
			assert.equal(run({ [name]: settings.TAILSCALE_HOST, TAILSCALE_IP: settings.TAILSCALE_IP }).stdout,
				"compose\n-f\ndocker-compose.yml\n-f\nremote.https.yml\n-f\nremote.tailscale.yml\nconfig\n");
		}
		assert.equal(run({ COMPOSE_FILE: "operator-compose.yml", WEB_HOST: "hub.example.com" }).stdout, "compose\nconfig\n");
		for (const version of ["1.29.2", "2.5.0", "2.6.0", "2.24.3"]) {
			const result = run({ TEST_COMPOSE_VERSION: version });
			assert.equal(result.status, 1);
			assert.match(result.stderr, /Docker Compose 2\.24\.4 or newer is required/);
		}
		assert.equal(run({ TEST_ENGINE_VERSION: "27.5.0" }, ["up", "--detach"]).status, 1);
		assert.equal(run({ TEST_ENGINE_VERSION: "28.0.0" }, ["up", "--detach"]).status, 0);
		for (const args of [["--env-file", "network.env", "config"], ["--env-file=network.env", "config"]]) {
			const result = run({}, args);
			assert.equal(result.status, 1);
			assert.match(result.stderr, /--env-file.*\.env/);
			assert.equal(result.stdout, "");
		}
	} finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("old checkout updater cannot reach Docker without release metadata even with COMPOSE_FILE set", () => {
	const scratch = mkdtempSync(join(process.env.UB_AGENTS_SCRATCH ?? tmpdir(), `hub-old-updater-${process.env.UB_AGENTS_RUN ?? "test"}-`));
	try {
		const log = join(scratch, "docker-calls");
		writeFileSync(log, "");
		writeFileSync(join(scratch, "docker"), `#!/bin/sh
printf '%s\\n' "$*" >> "$TEST_DOCKER_LOG"
if [ "$1 $2" = "compose version" ]; then printf '2.24.4\\n'; fi
`, { mode: 0o755 });
		const result = execute("bin/remote-compose.sh", {
			PATH: `${scratch}:${process.env.PATH}`, TEST_DOCKER_LOG: log, COMPOSE_FILE: "operator-compose.yml",
		}, ["up", "--build", "--detach"], scratch);
		assert.equal(result.status, 1);
		assert.match(result.stderr, /extracted release directory containing release\.json/);
		assert.equal(readFileSync(log, "utf8"), "", "must refuse before any Docker call");
	} finally { rmSync(scratch, { recursive: true, force: true }); }
});
