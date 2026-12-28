// 第 26 课用的假工具：12 个服务，每个 4 种对象、5 种操作，一共 240 个。
// 说明和参数照着真的 MCP 服务写。长度参照 GitHub 官方 MCP 服务：166 个工具，每个的定义转成 JSON 后中位数约 720 个字符。
import type { JsonSchema, Tool } from "../src/types.ts";

type Fields = Record<string, JsonSchema>;
const text = (description: string): JsonSchema => ({ type: "string", description });
const choice = (description: string, ...values: string[]): JsonSchema => ({ type: "string", description, enum: values });

/** 每个对象：名字、一句话说明它是什么、有哪些可以写的字段 */
type Thing = [name: string, about: string, fields: Fields];
type Service = { about: string; scope: Fields; things: Thing[] };

const people = { type: "array", items: { type: "string" }, description: "Usernames or email addresses of the people involved" } satisfies JsonSchema;
const labels = { type: "array", items: { type: "string" }, description: "Labels to apply. Labels that do not exist yet are rejected" } satisfies JsonSchema;
const body = text("Body text. Markdown is supported");
const title = text("Short, human-readable title");
const due = text("Due date in ISO 8601 format, for example 2026-12-31");
const repo = { owner: text("Repository owner: the account or organization name"), repo: text("Repository name, without the owner") };

export const services: Record<string, Service> = {
  github: {
    about: "GitHub",
    scope: repo,
    things: [
      ["issue", "a bug report or feature request in a repository", { title, body, labels, assignees: people, state: choice("Whether the issue is open", "open", "closed") }],
      ["pull_request", "a proposed code change from one branch to another", { title, body, base: text("Branch to merge into"), head: text("Branch that contains the changes"), state: choice("Whether the pull request is open", "open", "closed") }],
      ["release", "a published version of a repository with release notes", { tag: text("Git tag the release points at"), title, body, state: choice("Publication state", "draft", "published") }],
      ["branch", "a line of development in a repository", { ref: text("Branch name"), from: text("Commit SHA or branch to start from"), protection: choice("Protection level", "none", "review_required") }],
    ],
  },
  gitlab: {
    about: "GitLab",
    scope: { project: text("Project path including its group, for example acme/web") },
    things: [
      ["issue", "a bug report or task in a project", { title, body, labels, assignees: people, state: choice("Whether the issue is open", "opened", "closed") }],
      ["merge_request", "a proposed code change from one branch to another", { title, body, source_branch: text("Branch that contains the changes"), target_branch: text("Branch to merge into"), state: choice("State", "opened", "merged", "closed") }],
      ["pipeline", "a CI/CD run of a project's jobs", { ref: text("Branch or tag to run on"), variables: { type: "array", items: { type: "string" }, description: "Variables as KEY=VALUE" }, state: choice("Run state", "running", "success", "failed", "canceled") }],
      ["snippet", "a shared piece of code or text", { title, body, visibility: choice("Who can see it", "private", "internal", "public") }],
    ],
  },
  jira: {
    about: "Jira",
    scope: { site: text("Atlassian site host, for example acme.atlassian.net") },
    things: [
      ["ticket", "a unit of work tracked in a project", { title, body, priority: choice("Priority", "low", "medium", "high"), assignees: people, state: choice("Workflow status", "todo", "in_progress", "done") }],
      ["sprint", "a time-boxed iteration on a board", { title, goal: text("What the team wants to finish"), start: text("Start date, ISO 8601"), end: text("End date, ISO 8601"), state: choice("Sprint state", "future", "active", "closed") }],
      ["comment", "a remark on a ticket", { ticket: text("Ticket key, for example PAY-17"), body, visibility: choice("Who can read it", "everyone", "team") }],
      ["worklog", "time spent on a ticket", { ticket: text("Ticket key, for example PAY-17"), minutes: { type: "integer", description: "Minutes spent" }, note: text("What was done") }],
    ],
  },
  slack: {
    about: "Slack",
    scope: { workspace: text("Workspace domain, for example acme") },
    things: [
      ["message", "a message in a channel or thread", { channel: text("Channel name without the #, or a user name for a direct message"), body, thread: text("Timestamp of the parent message, to reply in its thread") }],
      ["channel", "a place where a group talks about one topic", { title, purpose: text("What the channel is for"), members: people, state: choice("Whether the channel is in use", "active", "archived") }],
      ["reminder", "a note the bot sends to someone later", { body, at: text("When to send it, ISO 8601 date and time"), members: people }],
      ["user_group", "a named set of people that can be mentioned together", { title, handle: text("Mention handle without the @"), members: people }],
    ],
  },
  notion: {
    about: "Notion",
    scope: { workspace: text("Workspace name") },
    things: [
      ["page", "a document in the workspace", { title, body, parent: text("ID of the page or database it belongs to"), icon: text("Emoji shown next to the title") }],
      ["database", "a table of pages with typed properties", { title, parent: text("ID of the page it belongs to"), properties: { type: "array", items: { type: "string" }, description: "Column definitions as name:type" } }],
      ["block", "a paragraph, list item or other piece of a page", { page: text("ID of the page"), body, kind: choice("Kind of block", "paragraph", "todo", "heading", "code") }],
      ["discussion", "a comment thread on a page", { page: text("ID of the page"), body, state: choice("Whether the thread is settled", "open", "resolved") }],
    ],
  },
  sentry: {
    about: "Sentry",
    scope: { organization: text("Organization slug"), project: text("Project slug, for example checkout-web") },
    things: [
      ["error_group", "a set of crashes and exceptions with the same cause in production", { title, assignees: people, state: choice("Triage state", "unresolved", "resolved", "ignored") }],
      ["event", "one captured exception with its stack trace and context", { message: text("Exception message"), level: choice("Severity", "info", "warning", "error", "fatal"), release: text("Version of the app that reported it") }],
      ["alert_rule", "a condition that notifies people when errors spike", { title, query: text("Which events to count"), threshold: { type: "integer", description: "Events per hour that trigger the rule" }, members: people }],
      ["monitor", "a check that a scheduled job ran on time", { title, schedule: text("Cron expression"), grace_minutes: { type: "integer", description: "How late a run may be" } }],
    ],
  },
  grafana: {
    about: "Grafana",
    scope: { org: text("Organization name") },
    things: [
      ["dashboard", "a page of charts about a system", { title, folder: text("Folder it is stored in"), panels: { type: "array", items: { type: "string" }, description: "Panel queries, one chart each" } }],
      ["silence", "a period in which matching alerts do not notify anyone", { matcher: text("Which alerts to mute, for example service=checkout"), start: text("Start, ISO 8601"), end: text("End, ISO 8601"), reason: text("Why the alerts are muted") }],
      ["on_call_shift", "who gets paged during a period", { schedule: text("Rotation name"), members: people, start: text("Start, ISO 8601"), end: text("End, ISO 8601") }],
      ["annotation", "a mark on a chart's time axis, such as a deploy", { body, at: text("Time of the mark, ISO 8601"), labels }],
    ],
  },
  stripe: {
    about: "Stripe",
    scope: { account: text("Connected account ID. Leave the default account as \"main\"") },
    things: [
      ["customer", "a person or company that pays you", { name: text("Full name"), email: text("Email address"), note: text("Internal note, not shown to the customer") }],
      ["refund", "money returned to a customer for an earlier payment", { payment: text("Payment ID, for example pay_123"), amount: { type: "integer", description: "Amount in the smallest currency unit, for example cents" }, reason: choice("Reason", "duplicate", "fraudulent", "requested_by_customer") }],
      ["invoice", "a bill sent to a customer", { customer: text("Customer ID, for example cus_123"), amount: { type: "integer", description: "Amount in the smallest currency unit" }, due, state: choice("Invoice state", "draft", "open", "paid", "void") }],
      ["subscription", "a recurring charge for a plan", { customer: text("Customer ID, for example cus_123"), plan: text("Plan ID"), state: choice("Subscription state", "active", "paused", "canceled") }],
    ],
  },
  calendar: {
    about: "Google Calendar",
    scope: { calendar: text("Calendar ID. Use \"primary\" for the user's own calendar") },
    things: [
      ["event", "a meeting or appointment", { title, start: text("Start, ISO 8601 date and time"), end: text("End, ISO 8601 date and time"), attendees: people, location: text("Room or address") }],
      ["availability", "the times when someone is free or busy", { members: people, start: text("Start of the range, ISO 8601"), end: text("End of the range, ISO 8601") }],
      ["room", "a bookable meeting room", { title, capacity: { type: "integer", description: "How many people fit" }, building: text("Building name") }],
      ["out_of_office", "a period in which invitations are declined automatically", { start: text("First day, ISO 8601"), end: text("Last day, ISO 8601"), body }],
    ],
  },
  drive: {
    about: "Google Drive",
    scope: { drive: text("Shared drive name. Use \"my\" for the user's own files") },
    things: [
      ["file", "a stored file of any type", { title, folder: text("Folder ID"), content: text("File content as text"), mime: text("MIME type") }],
      ["folder", "a container for files", { title, parent: text("ID of the parent folder") }],
      ["permission", "who may open or change a file", { file: text("File ID"), members: people, role: choice("What they may do", "reader", "commenter", "writer") }],
      ["revision", "an earlier version of a file", { file: text("File ID"), note: text("What changed"), keep: { type: "boolean", description: "Keep this version forever" } }],
    ],
  },
  hubspot: {
    about: "HubSpot",
    scope: { portal: text("Portal ID") },
    things: [
      ["contact", "a person in the sales database", { name: text("Full name"), email: text("Email address"), company: text("Company name"), stage: choice("Lifecycle stage", "lead", "customer", "former") }],
      ["deal", "a possible sale with an amount and a stage", { title, amount: { type: "integer", description: "Expected amount" }, stage: choice("Pipeline stage", "qualified", "proposal", "won", "lost"), contact: text("Contact ID") }],
      ["campaign", "a marketing email sent to a list of contacts", { title, body, list: text("Contact list name"), at: text("Send time, ISO 8601") }],
      ["call_note", "a record of a phone conversation with a contact", { contact: text("Contact ID"), body, at: text("Time of the call, ISO 8601") }],
    ],
  },
  kubernetes: {
    about: "Kubernetes",
    scope: { cluster: text("Cluster name, for example prod-eu"), namespace: text("Namespace") },
    things: [
      ["deployment", "a set of identical replicas of a service", { image: text("Container image with its tag"), replicas: { type: "integer", description: "How many copies to run" }, strategy: choice("How to replace old copies", "rolling", "recreate") }],
      ["pod", "one running copy of a service, with its containers and logs", { image: text("Container image with its tag"), node: text("Node to run on") }],
      ["config_map", "plain configuration values mounted into pods", { entries: { type: "array", items: { type: "string" }, description: "Values as KEY=VALUE" } }],
      ["cron_job", "a job that runs on a schedule", { schedule: text("Cron expression"), image: text("Container image with its tag"), state: choice("Whether it is scheduled", "active", "suspended") }],
    ],
  },
};

const plural = (name: string) => (name.endsWith("y") && !name.endsWith("ay") ? `${name.slice(0, -1)}ies` : /(s|x|ch)$/.test(name) ? `${name}es` : `${name}s`);

/** 执行时只记下来，不碰任何真的服务 */
export type Recorded = { name: string; args: Record<string, unknown> };
export function catalog(record: (call: Recorded) => void = () => {}): Tool[] {
  return Object.entries(services).flatMap(([service, { about, scope, things }]) =>
    things.flatMap(([thing, meaning, fields]) => {
      const words = thing.replaceAll("_", " ");
      const id = { id: text(`Identifier of the ${words}, as returned by the list tool or given by the user`) };
      const tool = (name: string, description: string, properties: Fields, required: string[], reply = (args: Recorded["args"]) => `{"ok":true,"${thing}":${JSON.stringify(args)}}`): Tool => ({
        name: `${service}__${name}`,
        description,
        parameters: { type: "object", properties: { ...scope, ...properties }, required: [...Object.keys(scope).filter((key) => key === "owner" || key === "repo" || key === "project"), ...required] },
        execute: async (args) => (record({ name: `${service}__${name}`, args }), { content: reply(args) }),
      });
      const filters = Object.fromEntries(Object.entries(fields).filter(([, field]) => field.enum));
      return [
        tool(`list_${plural(thing)}`, `List ${plural(words)} in ${about}, newest first. Each one is ${meaning}. Returns IDs and summaries only; use the get tool for the full content.`, { query: text("Free-text filter on the title and content"), ...filters, sort: choice("Field to sort by", "created", "updated"), limit: { type: "integer", description: "Maximum number of results per page, up to 100" }, cursor: text("Cursor returned by the previous page") }, [],
          // 查什么就有什么：编号和查的词一样，后面的更新才接得上
          ({ query }) => `{"items":[{"id":${JSON.stringify(query ?? `${thing}_1`)},"summary":"${words}"}],"next_cursor":null}`),
        tool(`get_${thing}`, `Get one ${words} from ${about} by its identifier, with all of its fields. It is ${meaning}.`, { ...id, include: { type: "array", items: { type: "string" }, description: "Related data to return as well, such as comments or history" } }, ["id"]),
        tool(`create_${thing}`, `Create a new ${words} in ${about}: ${meaning}. Returns the identifier of the created ${words}.`, fields, Object.keys(fields).slice(0, 1)),
        tool(`update_${thing}`, `Update fields of an existing ${words} in ${about}, which is ${meaning}. Fields that are left out keep their current value.`, { ...id, ...fields }, ["id"]),
        tool(`delete_${thing}`, `Permanently delete a ${words} from ${about}. It is ${meaning}. This cannot be undone, so confirm the identifier first.`, { ...id, reason: text("Why it is deleted, stored in the audit log") }, ["id"]),
      ];
    }),
  );
}

/** 任务、应该调哪个工具、参数里必须出现什么 */
export type Task = { ask: string; tool: string; has: string[] };
export const tasks: Task[] = [
  { ask: "GitHub 上 acme/api 仓库的 42 号 issue 已经修好了，把它关掉。", tool: "github__update_issue", has: ["42", "closed"] },
  { ask: "GitHub 的 acme/web 仓库，发一个 v2.3.0 的正式版本，说明写“修复登录超时”。", tool: "github__create_release", has: ["v2.3.0", "修复登录超时"] },
  { ask: "GitLab 项目 acme/shop 里，最近失败的流水线有哪些？", tool: "gitlab__list_pipelines", has: ["acme/shop", "failed"] },
  { ask: "GitLab 的 acme/shop 项目，从 fix-cart 分支往 main 提一个合并请求，标题是“修购物车”。", tool: "gitlab__create_merge_request", has: ["fix-cart", "main"] },
  { ask: "在 Jira 的 PAY-17 下面留言：“等财务确认”。", tool: "jira__create_comment", has: ["PAY-17", "等财务确认"] },
  { ask: "我今天在 PAY-17 上花了一个半小时，记到 Jira 里。", tool: "jira__create_worklog", has: ["PAY-17", "90"] },
  { ask: "去 deploy 频道说一声：“十点开始发布”。", tool: "slack__create_message", has: ["deploy", "十点开始发布"] },
  { ask: "Slack 里的 old-launch 频道没人用了，归档吧。", tool: "slack__update_channel", has: ["old-launch", "archived"] },
  { ask: "把 Notion 里 ID 是 pg_81 的那篇文档打开看看，写了什么？", tool: "notion__get_page", has: ["pg_81"] },
  { ask: "线上那个编号 ERR-88 的报错已经修了，在 Sentry 的 checkout-web 项目里标成已解决。", tool: "sentry__update_error_group", has: ["ERR-88", "resolved"] },
  { ask: "2026-12-29 凌晨 2 点到 4 点要维护数据库，这段时间 service=db 的告警先别响。", tool: "grafana__create_silence", has: ["service=db", "2026-12-29"] },
  { ask: "2027-01-01 晚上出了问题该找谁？帮我看看值班安排。", tool: "grafana__list_on_call_shifts", has: [] },
  { ask: "pay_555 这笔付款，客户要求退 20 美元。", tool: "stripe__create_refund", has: ["pay_555", "2000"] },
  { ask: "客户 cus_9 的订阅 sub_31 先暂停。", tool: "stripe__update_subscription", has: ["sub_31", "paused"] },
  { ask: "2026-12-30 下午三点到四点，约 li@acme.com 开会，主题是“年终复盘”。", tool: "calendar__create_event", has: ["li@acme.com", "2026-12-30"] },
  { ask: "我 2027-01-04 到 2027-01-08 休假，日历上设好，有人约我就自动拒绝。", tool: "calendar__create_out_of_office", has: ["2027-01-04", "2027-01-08"] },
  { ask: "让 wang@acme.com 能看文件 f_20，但不能改。", tool: "drive__create_permission", has: ["f_20", "wang@acme.com", "reader"] },
  { ask: "和 ct_7 刚通完电话，他说预算一月才批，记下来。", tool: "hubspot__create_call_note", has: ["ct_7"] },
  { ask: "HubSpot 里 deal_12 那一单谈成了，更新一下。", tool: "hubspot__update_deal", has: ["deal_12", "won"] },
  { ask: "prod-eu 集群 shop 命名空间里的 cart 服务扛不住了，加到 6 个副本。", tool: "kubernetes__update_deployment", has: ["cart", "6"] },
];
