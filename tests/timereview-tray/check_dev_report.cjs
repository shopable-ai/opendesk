#!/usr/bin/env node
"use strict";

// Run with the local Vue launcher and the same server database used by check_dev_server.py.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync, realpathSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.TIMEREVIEW_PLAYWRIGHT_MODULE || "playwright");

const ORIGIN = "http://127.0.0.1:19100";
const LOGIN = "/dev/app/user/login/loginSimple";
const DAYS = "/dev/app/todo/action/days";
const DICT = "/dev/app/todo/exe/dict";
const TASKS = "/dev/app/todo/task/page";
const PERSON = "/dev/app/user/info/person";
const FIRST_DAY = "2026-12-03";
const SECOND_DAY = "2026-12-04";

function successful(page, route, day) {
	return page.waitForResponse(response => {
		const url = new URL(response.url());
		return url.origin === ORIGIN && url.pathname === route && (!day || url.searchParams.get("day") === day);
	}, { timeout: 40_000 });
}

async function data(response) {
	assert.equal(response.status(), 200, new URL(response.url()).pathname);
	const result = await response.json();
	assert.equal(result.code, 1000);
	return result.data;
}

async function reportVisualState(page) {
	await page.locator(".q-notification").first().waitFor({ state: "hidden", timeout: 12_000 });
	const icons = await page.locator(".page-time-review .review-toolbar .material-icons").evaluateAll(async elements => {
		await document.fonts.load('24px "Material Icons"');
		await document.fonts.ready;
		return elements.map(element => {
			const range = document.createRange();
			const label = element.firstElementChild || element;
			range.selectNodeContents(label);
			return { name: label.textContent, font: getComputedStyle(label).fontFamily,
				width: range.getBoundingClientRect().width, iconWidth: element.getBoundingClientRect().width };
		});
	});
	assert.deepEqual(icons.map(icon => icon.name), ["arrow_back_ios_new", "event", "arrow_forward_ios", "refresh", "settings"]);
	for (const icon of icons) {
		assert.match(icon.font, /Material Icons/);
		assert.ok(icon.width > 0 && icon.width <= icon.iconWidth + 1, JSON.stringify(icon));
	}
	return { icons, visibleNotifications: await page.locator(".q-notification:visible").count() };
}

async function inspectDay(page, response, expected, date, screenshot) {
	const { list } = await data(response);
	assert.deepEqual(list, expected);
	assert.equal(new URL(response.url()).searchParams.get("getType"), "1");
	if (expected.length) {
		const table = page.locator(".page-time-review .mobileHiddenX table");
		for (const row of expected) {
			const rendered = table.getByRole("row").filter({ has: page.getByRole("cell", { name: row.name, exact: true }) });
			await rendered.waitFor({ state: "visible", timeout: 20_000 });
			const text = await rendered.innerText();
			assert.ok(text.includes(row.name) && text.includes(row.createTime.slice(11, 16)), text);
			await page.locator(".page-time-review table").nth(1)
				.getByRole("cell", { name: row.name, exact: true }).waitFor({ timeout: 10_000 });
		}
	} else {
		await page.getByText("这一天还没有活动记录。", { exact: true }).first().waitFor({ timeout: 20_000 });
		assert.equal(await page.locator(".page-time-review .mobileHiddenX tbody tr").count(), 0);
	}
	assert.equal(await page.getByRole("textbox", { name: "回顾日期" }).inputValue(), date.replaceAll("-", "/"));
	assert.equal(await page.getByTestId("time-review-load-error").count(), 0);
	const visual = await reportVisualState(page);
	assert.equal(visual.visibleNotifications, 0);
	await page.clock.runFor(1200); // Capture the settled canvas charts after a date change.
	await page.screenshot({ path: screenshot, animations: "disabled" });
	return { rows: list.map(({ eventKey, createTime, timestamp, userId, name }) =>
		({ eventKey, createTime, timestamp, userId, name })), visual };
}

async function main() {
	assert.equal(process.argv.length, 3, "Pass the successful development-service run directory.");
	const run = realpathSync(process.argv[2]);
	const runtime = path.resolve(__dirname, "../../.runtime");
	assert.ok(run.startsWith(runtime + path.sep), "Expected a local evidence directory.");
	const receipt = JSON.parse(readFileSync(path.join(run, "result.json"), "utf8"));
	assert.equal(receipt.status, "passed");
	const browser = await chromium.launch();
	const reports = [];
	try {
		for (const account of [42, 43]) {
			const database = path.join(run, "server-x", "timereview-server.sqlite");
			const [credentials] = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", database,
				"SELECT username, password FROM account WHERE id=" + account], { encoding: "utf8" }));
			const context = await browser.newContext({ viewport: { width: 1440, height: 1200 },
				locale: "zh-CN", timezoneId: "Asia/Shanghai", serviceWorkers: "block" });
			const page = await context.newPage();
			const time = new Date("2026-12-03T12:00:00+08:00");
			// Start on the fixture day and let the chart animation clock advance normally.
			await page.clock.install({ time });
			const blocked = [];
			await page.route("**/*", route => {
				const origin = new URL(route.request().url()).origin;
				if (origin === ORIGIN) return route.continue();
				blocked.push(origin);
				return route.abort();
			});
			const failed = [];
			page.on("pageerror", error => failed.push(error.message));
			page.on("response", response => {
				if (response.status() >= 400) failed.push(response.status() + " " + new URL(response.url()).pathname);
			});
			await page.goto(ORIGIN + "/login", { waitUntil: "domcontentloaded" });
			await page.getByRole("textbox", { name: "账号：邮箱或用户名" }).fill(credentials.username);
			await page.getByRole("textbox", { name: "密码或短信验证码" }).fill(credentials.password);
			try {
				const [login, dict, initial, tasks, person] = await Promise.all([
					successful(page, LOGIN), successful(page, DICT), successful(page, DAYS, FIRST_DAY),
					successful(page, TASKS), successful(page, PERSON), page.getByRole("button", { name: "确定", exact: true }).click(),
				]);
				assert.equal(login.request().method(), "POST");
				assert.equal((await data(person)).id, account);
				assert.equal(dict.request().method(), "GET");
				assert.deepEqual(await data(dict), {});
				assert.deepEqual((await data(tasks)).list, []);
				const first = await inspectDay(page, initial, account === 42 ? receipt.days[FIRST_DAY] : [],
					FIRST_DAY, path.join(run, "vue-" + account + "-03.png"));
				const [next] = await Promise.all([successful(page, DAYS, SECOND_DAY),
					page.getByRole("button", { name: "后一天" }).click()]);
				const second = await inspectDay(page, next, account === 42 ? receipt.days[SECOND_DAY] : [],
					SECOND_DAY, path.join(run, "vue-" + account + "-04.png"));
				const reportPath = new URL(page.url()).pathname;
				assert.equal(reportPath, "/todo/time-review");
				assert.deepEqual(failed, []);
				reports.push({ account, path: reportPath, days: { [FIRST_DAY]: first.rows, [SECOND_DAY]: second.rows },
					visual: { [FIRST_DAY]: first.visual, [SECOND_DAY]: second.visual }, blockedOrigins: [...new Set(blocked)] });
			} catch (error) {
				const report = page.locator(".page-time-review");
				const rendered = await report.count() ? await report.innerText({ timeout: 2_000 }).catch(() => "") : "";
				const notifications = await page.locator(".q-notification__message").allTextContents();
				const diagnostic = { error: error.message, path: new URL(page.url()).pathname, failed, blocked,
					notifications, rendered };
				writeFileSync(path.join(run, "vue-errors.json"), JSON.stringify(diagnostic, null, 2));
				throw error;
			} finally {
				await context.close();
			}
		}
		const result = { status: "passed", reports };
		writeFileSync(path.join(run, "vue-result.json"), JSON.stringify(result, null, 2) + "\n");
		console.log(JSON.stringify(result));
	} finally {
		await browser.close();
	}
}

main().catch(error => {
	console.error(error.message);
	process.exitCode = 1;
});
