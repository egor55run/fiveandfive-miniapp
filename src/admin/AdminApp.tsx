import { useCallback, useEffect, useState } from 'react';
import { BOT_USERNAME, getInitData, isInsideTelegram } from '../lib/telegram';
import {
  getAdminMe,
  isUnauthorized,
  loginWithInitData,
  loginWithWidget,
  logout,
  type AdminInfo,
  type AdminSection,
  type WidgetPayload,
} from './api';
import EventsSection from './EventsSection';
import ParticipantsSection from './ParticipantsSection';
import ResultsSection from './ResultsSection';
import OpeningSection from './OpeningSection';
import PromoSection from './PromoSection';
import BroadcastsSection from './BroadcastsSection';
import SettingsSection from './SettingsSection';
import FinanceSection from './FinanceSection';
import PickupSection from './PickupSection';
import AdminsSection from './AdminsSection';
import JournalSection from './JournalSection';
import TelegramLoginButton from './TelegramLoginButton';
import './admin.css';

type Tab = 'pickup' | 'events' | 'participants' | 'results' | 'finance' | 'promo' | 'broadcasts' | 'opening' | 'settings' | 'admins' | 'journal';
type Phase = 'checking' | 'anonymous' | 'authed';

/** Вкладка → раздел прав (2026-11-27); 'owner' — только владелец. Сервер проверяет то же самое. */
const TABS: { id: Tab; label: string; need: AdminSection | 'owner' }[] = [
  { id: 'pickup', label: 'Выдача', need: 'pickup' },
  { id: 'events', label: 'Старты', need: 'events' },
  { id: 'participants', label: 'Участники', need: 'participants' },
  { id: 'results', label: 'Результаты', need: 'results' },
  { id: 'finance', label: 'Финансы', need: 'finance' },
  { id: 'promo', label: 'Промокоды', need: 'settings' },
  { id: 'broadcasts', label: 'Рассылки', need: 'broadcasts' },
  { id: 'opening', label: 'Об открытии', need: 'broadcasts' },
  { id: 'settings', label: 'Настройки', need: 'settings' },
  { id: 'admins', label: 'Админы', need: 'owner' },
  { id: 'journal', label: 'Журнал', need: 'owner' },
];

const canSee = (a: AdminInfo | null, need: AdminSection | 'owner') =>
  Boolean(a && (a.owner || (need !== 'owner' && a.sections?.includes(need))));

export default function AdminApp() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [admin, setAdmin] = useState<AdminInfo | null>(null);
  const [tab, setTab] = useState<Tab>('events');
  const tabs = TABS.filter((t) => canSee(admin, t.need));
  // Вкладка, к которой нет доступа (или только «Выдача»), — первая доступная.
  const current: Tab | null = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? null;
  const [loginError, setLoginError] = useState<string | null>(null);

  /**
   * При загрузке спрашиваем сервер, жива ли cookie-сессия. Если нет и мы внутри
   * Telegram — пробуем войти по initData, чтобы не заставлять жать виджет там,
   * где Telegram уже знает, кто мы.
   */
  const bootstrap = useCallback(async () => {
    setPhase('checking');
    setLoginError(null);
    try {
      const me = await getAdminMe();
      setAdmin(me.admin);
      setPhase('authed');
      return;
    } catch (err) {
      if (!isUnauthorized(err)) {
        setLoginError(err instanceof Error ? err.message : 'Сервер недоступен');
        setPhase('anonymous');
        return;
      }
    }

    if (isInsideTelegram()) {
      try {
        await loginWithInitData(getInitData());
        setAdmin((await getAdminMe()).admin);
        setPhase('authed');
        return;
      } catch (err) {
        // 403 значит «аккаунт не администратор» — это осмысленный ответ,
        // показываем его; остальное просто отправляет на экран входа.
        setLoginError(err instanceof Error ? err.message : null);
      }
    }

    setPhase('anonymous');
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void bootstrap();
  }, [bootstrap]);

  const onWidgetAuth = async (payload: WidgetPayload) => {
    setLoginError(null);
    try {
      await loginWithWidget(payload);
      setAdmin((await getAdminMe()).admin);
      setPhase('authed');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Не удалось войти');
    }
  };

  const onLogout = async () => {
    await logout().catch(() => {});
    setAdmin(null);
    setPhase('anonymous');
  };

  if (phase === 'checking') {
    return (
      <main className="ad-shell ad-shell--center">
        <p className="ad-msg">Проверяем сессию…</p>
      </main>
    );
  }

  if (phase === 'anonymous') {
    return (
      <main className="ad-shell ad-shell--center">
        <div className="ad-card ad-login">
          <h1>FIVE&amp;FIVE</h1>
          <p className="ad-login__sub">Панель администратора</p>
          <p className="ad-hint">
            Пароля нет — вход по Telegram-аккаунту. Доступ открыт только
            аккаунтам из списка администраторов.
          </p>
          {loginError && <p className="ad-msg ad-msg--error">{loginError}</p>}
          <TelegramLoginButton botUsername={BOT_USERNAME} onAuth={onWidgetAuth} />
          <p className="ad-hint ad-hint--dim">
            Кнопка не появилась? Домен должен быть привязан к боту через
            @BotFather → /setdomain.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="ad-shell">
      <header className="ad-top">
        <div className="ad-top__brand">
          <strong>FIVE&amp;FIVE</strong>
          <span>админка</span>
        </div>
        <nav className="ad-tabs">
          {tabs.length > 1 && tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`ad-tab${current === t.id ? ' ad-tab--active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="ad-top__user">
          <span>
            {admin?.name || (admin?.username ? `@${admin.username}` : `id ${admin?.telegramId ?? '—'}`)}
            {admin?.owner ? ' · владелец' : ''}
          </span>
          <button type="button" className="ad-btn ad-btn--sm" onClick={() => void onLogout()}>
            Выйти
          </button>
        </div>
      </header>

      {current === null && <p className="ad-msg ad-msg--error">У вашего аккаунта нет доступа ни к одному разделу. Обратитесь к владельцу.</p>}
      {current === 'pickup' && <PickupSection owner={Boolean(admin?.owner)} />}
      {current === 'events' && <EventsSection />}
      {current === 'participants' && <ParticipantsSection canRefund={canSee(admin, 'finance')} />}
      {current === 'results' && <ResultsSection />}
      {current === 'finance' && <FinanceSection />}
      {current === 'promo' && <PromoSection />}
      {current === 'broadcasts' && <BroadcastsSection />}
      {current === 'opening' && <OpeningSection />}
      {current === 'settings' && <SettingsSection />}
      {current === 'admins' && <AdminsSection />}
      {current === 'journal' && <JournalSection />}
    </main>
  );
}
