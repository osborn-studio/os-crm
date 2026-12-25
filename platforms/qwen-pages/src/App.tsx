import { useCallback, useEffect, useState } from "react";
import { api, setDefaultPersonRange } from "./api";
import { Notification, User } from "./types";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Customers } from "./pages/Customers";
import { Opportunities } from "./pages/Opportunities";
import { Contracts } from "./pages/Contracts";
import { Receipts } from "./pages/Receipts";
import { Settings } from "./pages/Settings";
import { KnowledgePage } from "./pages/Knowledge";
import { ActionsPage, ContactsPage, FollowUpsPage, InvoicesPage, LeadsPage, NotificationsPage, OrdersPage, PlansPage, ProductsPage, TicketsPage } from "./pages/Modules";
import { ProjectsPage } from "./pages/Projects";
import { ApprovalsPage } from "./pages/Approvals";
import { AnalyticsPage } from "./pages/Analytics";
import { CalendarPage } from "./pages/Calendar";
import { AIPage } from "./pages/AI";
import { PoolPage } from "./pages/Pool";
import { AllocationPage } from "./pages/Allocation";
import { HandoverPage } from "./pages/Handover";
import { LedgerPage, AgingPage, CollectionsPage, SourceArchivesPage } from "./pages/Finance";
import { IntegrationsPage } from "./pages/Integrations";
import { Icon } from "./Icon";

interface NavItem { key: string; label: string; icon: string }
interface NavGroup { title?: string; items: NavItem[] }
const NAV: NavGroup[] = [
  { items: [
    { key: "dashboard", label: "经营工作台", icon: "◧" },
    { key: "calendar", label: "日程与业务推进", icon: "◷" },
    { key: "analytics", label: "合同与收款统计", icon: "◫" },
  ] },
  { title: "客户经营", items: [
    { key: "customers", label: "客户档案", icon: "◉" },
    { key: "allocation", label: "客户分配工作台", icon: "⇄" },
    { key: "handover", label: "客户整体交接", icon: "⇉" },
    { key: "contacts", label: "联系人", icon: "☰" },
    { key: "pool-public", label: "公海客户", icon: "◍" },
    { key: "pool-private", label: "私海客户", icon: "◉" },
    { key: "leads", label: "线索管理", icon: "◇" },
    { key: "followups", label: "跟进记录", icon: "✎" },
    { key: "actions", label: "行动计划", icon: "✓" },
  ] },
  { title: "销售管理", items: [
    { key: "opportunities", label: "商机与报价", icon: "◈" },
    { key: "board", label: "商机看板", icon: "▦" },
    { key: "products", label: "产品目录", icon: "▣" },
    { key: "knowledge", label: "产品报价与客户项目知识", icon: "◪" },
  ] },
  { title: "合同与订单", items: [
    { key: "contracts", label: "合同管理", icon: "▤" },
    { key: "orders", label: "订单管理", icon: "▥" },
    { key: "source-archives", label: "历史资料与补录来源", icon: "▧" },
  ] },
  { title: "项目交付", items: [
    { key: "projects", label: "项目总览", icon: "⚑" },
    { key: "tickets", label: "售后服务工单", icon: "✉" },
  ] },
  { title: "财务中心", items: [
    { key: "receipts", label: "收款台账与核销", icon: "¥" },
    { key: "plans", label: "收款计划", icon: "≡" },
    { key: "invoices", label: "发票记录", icon: "▧" },
    { key: "aging", label: "账龄分析", icon: "◔" },
    { key: "collections", label: "回款与应收分析", icon: "◫" },
  ] },
  { items: [
    { key: "notifications", label: "站内通知", icon: "🔔" },
    { key: "approvals", label: "审批中心", icon: "✔" },
    { key: "ai", label: "AI与智能体", icon: "✦" },
    { key: "integrations", label: "钉钉集成", icon: "⚯" },
    { key: "settings", label: "系统管理", icon: "⚙" },
  ] },
];
const ALL_KEYS = NAV.flatMap((g) => g.items.map((i) => i.key));
const LABELS: Record<string, string> = Object.fromEntries(NAV.flatMap((g) => g.items.map((i) => [i.key, i.label])));
const MOBILE_TABS = [
  { key: "dashboard", label: "工作台", icon: "◧" },
  { key: "customers", label: "客户", icon: "◉" },
  { key: "opportunities", label: "商机", icon: "◈" },
  { key: "contracts", label: "合同", icon: "▤" },
  { key: "_menu", label: "更多", icon: "☰" },
];

function useRoute(): [string, string | null] {
  const parse = () => {
    const hash = window.location.hash.replace(/^#\/?/, "");
    const [page, id] = hash.split("/");
    return [page || "dashboard", id ?? null] as [string, string | null];
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const handler = () => setRoute(parse());
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);
  return route;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [route, customerId] = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const applyUser = useCallback((u: User | null) => { setDefaultPersonRange(u?.default_scope); setUser(u); }, []);

  useEffect(() => {
    api.get<{ user: User }>("/api/auth/me").then((r) => applyUser(r.user)).catch(() => applyUser(null)).finally(() => setReady(true));
  }, [applyUser]);
  useEffect(() => {
    if (!user) return;
    api.get<{ notifications: Notification[] }>("/api/notifications")
      .then((r) => setUnread(r.notifications.filter((n) => !n.read).length)).catch(() => {});
  }, [user, route]);

  const logout = useCallback(async () => {
    try { await api.post("/api/auth/logout"); } catch { /* ignore */ }
    applyUser(null);
    window.location.hash = "#/dashboard";
  }, [applyUser]);

  if (!ready) return <div className="boot">伴圆CRM · 加载中</div>;
  if (!user) return <Login onLogin={applyUser} />;

  const nav = (key: string) => { window.location.hash = `#/${key}`; setMenuOpen(false); };
  const active = ALL_KEYS.includes(route) ? route : "dashboard";

  const page = (() => {
    switch (active) {
      case "dashboard": return <Dashboard user={user} />;
      case "calendar": return <CalendarPage user={user} />;
      case "analytics": return <AnalyticsPage user={user} />;
      case "customers": return <Customers user={user} customerId={customerId} />;
      case "allocation": return <AllocationPage user={user} />;
      case "handover": return <HandoverPage user={user} />;
      case "contacts": return <ContactsPage />;
      case "pool-public": return <PoolPage pool="public" user={user} />;
      case "pool-private": return <PoolPage pool="private" user={user} />;
      case "leads": return <LeadsPage />;
      case "followups": return <FollowUpsPage />;
      case "actions": return <ActionsPage />;
      case "opportunities": return <Opportunities user={user} oppId={customerId} />;
      case "board": return <Opportunities user={user} board oppId={customerId} />;
      case "products": return <ProductsPage />;
      case "knowledge": return <KnowledgePage user={user} />;
      case "contracts": return <Contracts user={user} contractId={customerId} />;
      case "orders": return <OrdersPage user={user} />;
      case "projects": return <ProjectsPage user={user} />;
      case "tickets": return <TicketsPage />;
      case "receipts": return <LedgerPage user={user} />;
      case "receipt-entry": return <Receipts user={user} />;
      case "aging": return <AgingPage user={user} />;
      case "collections": return <CollectionsPage user={user} />;
      case "source-archives": return <SourceArchivesPage />;
      case "plans": return <PlansPage />;
      case "invoices": return <InvoicesPage />;
      case "notifications": return <NotificationsPage />;
      case "approvals": return <ApprovalsPage user={user} />;
      case "ai": return <AIPage user={user} />;
      case "integrations": return <IntegrationsPage user={user} />;
      case "settings": return <Settings user={user} />;
      default: return <Dashboard user={user} />;
    }
  })();

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <div className="brand">
          <span className="brand-mark">伴</span>
          <div>
            <div className="brand-name">伴圆CRM</div>
            <div className="brand-sub">TB · Customer OS</div>
          </div>
        </div>
        <nav className="side-nav">
          {NAV.map((g, gi) => {
            const gk = g.title ?? `top${gi}`;
            const isCollapsed = collapsed[gk];
            return (
              <div className="nav-group" key={gk}>
                {g.title ? (
                  <div className="nav-group-title" onClick={() => setCollapsed({ ...collapsed, [gk]: !isCollapsed })}>
                    <span>{g.title}</span><span>{isCollapsed ? "▶" : "▲"}</span>
                  </div>
                ) : null}
                {!isCollapsed && g.items.filter((item) => !["allocation", "handover", "knowledge"].includes(item.key) || user.role === "admin").map((item) => (
                  <button key={item.key} className={`side-item ${g.title ? "" : "top"} ${active === item.key ? "active" : ""}`} onClick={() => nav(item.key)}>
                    <span className="side-icon"><Icon name={item.key} /></span>{item.label}
                    {item.key === "notifications" && unread > 0 ? <span className="bell-dot">{unread}</span> : null}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="side-user">
          <div className="side-user-name">{user.name}</div>
          <div className="side-user-role">{user.role === "admin" ? "管理员" : "成员"} · {user.username}</div>
          <button className="link-btn" onClick={logout}>退出登录</button>
        </div>
      </aside>
      <div className="content-wrap">
        <div className="topbar">
          <span className="topbar-title">{LABELS[active] ?? "经营工作台"}</span>
          <span className="env-badge">千问云端版</span>
          <span className="topbar-spacer" />
          <button className="bell" onClick={() => nav("notifications")}><Icon name="notifications" size={18} />{unread > 0 ? <span className="bell-dot">{unread}</span> : null}</button>
          <span className="avatar">{user.name.slice(0, 1)}</span>
          <span className="topbar-user">{user.name}</span>
        </div>
        <div className="mobile-top">
          <button className="icon-btn" onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          <span className="brand-mark" style={{ width: 28, height: 28, fontSize: 15 }}>伴</span>
          <b style={{ fontSize: 14 }}>伴圆CRM</b>
          <span style={{ flex: 1 }} />
          <button className="bell" onClick={() => nav("notifications")}><Icon name="notifications" size={18} />{unread > 0 ? <span className="bell-dot">{unread}</span> : null}</button>
        </div>
        <main className="main">{page}</main>
      </div>
      <nav className="tabbar">
        {MOBILE_TABS.map((t) => (
          <button key={t.key} className={`tab-item ${active === t.key ? "active" : ""}`} onClick={() => t.key === "_menu" ? setMenuOpen(true) : nav(t.key)}>
            <span className="tab-icon"><Icon name={t.key} size={18} /></span><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}