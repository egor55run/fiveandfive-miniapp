import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, CalendarX2, FileText, Map, MessageCircleQuestion, Pencil, PersonStanding, ShieldCheck, ShoppingBag, Ticket } from 'lucide-react';
import { BOT_ASK_LINK, openBotAsk } from '../lib/telegram';
import Header from './Header';
import DocLink from './legal/DocLink';
import { ApiError, patchMe, type EventDto, type MeRatingDto, type MeRegistrationDto, type UserDto } from '../lib/api';
import { pickupLines } from '../lib/pickup';
import { pointsCaption } from '../lib/rating';
import type { RaceResult } from '../data/results';
import { useSeasonProgress } from '../hooks/useSeasonProgress';
// TODO: номер участника бэкенд пока не отдаёт — см. комментарий в файле.
import FitTitle from './FitTitle';
import TicketQr from './TicketQr';
import DiplomaButtons from './DiplomaButtons';
import RouteCarousel from './RouteCarousel';
import { routeMapsOf } from '../lib/routeMaps';

type Props = {
  participant: UserDto | null;
  // Старты, на которые участник зарегистрировался в этой сессии.
  registeredEvents: EventDto[];
  // Регистрации из /me: стартовый номер, цена со скидкой.
  registrations?: MeRegistrationDto[];
  // Свои баллы и место в рейтинге сезона.
  rating?: MeRatingDto | null;
  // Пройденные старты с внесённым результатом, от старых к новым.
  results: RaceResult[];
  // Ближайший старт вообще — запасной вариант, если регистраций нет.
  nearest: EventDto | null;
  // Профиль сохранён на сервере — поднять свежего пользователя в состояние приложения.
  onUserUpdated: (user: UserDto) => void;
  onViewRaces: () => void;
  /** Открыть протокол старта (история забегов). */
  onOpenResults?: (slug: string) => void;
  /** Итоги сезона подведены — баннер «Ваши итоги сезона». */
  seasonSummary?: { year: number; title: string } | null;
  onOpenSummary?: () => void;
};

type EditKey = 'birthDate' | 'phone' | 'email';

const TZ = 'Asia/Almaty';
const dateShort = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  timeZone: TZ,
});
const timeFmt = new Intl.DateTimeFormat('ru-RU', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: TZ,
});

// «31 день / 2 дня / 5 дней» — русское склонение.
function pluralDays(n: number): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'дней';
  if (mod10 === 1) return 'день';
  if (mod10 >= 2 && mod10 <= 4) return 'дня';
  return 'дней';
}

// «1 этап / 2 этапа / 5 этапов» — как pluralDays.
function pluralStages(n: number): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'этапов';
  if (mod10 === 1) return 'этап';
  if (mod10 >= 2 && mod10 <= 4) return 'этапа';
  return 'этапов';
}

function daysUntil(target: Date, now: number): number {
  const diff = target.getTime() - now;
  return diff <= 0 ? 0 : Math.floor(diff / 86_400_000);
}

// yyyy-mm-dd (input[type=date]) → 14.12.1999
function formatDob(value: string | null | undefined): string {
  if (!value) return '';
  const [y, m, d] = value.split('-');
  return y && m && d ? `${d}.${m}.${y}` : value;
}

function ProfileScreen({
  participant,
  registeredEvents,
  registrations = [],
  rating = null,
  results,
  nearest,
  onUserUpdated,
  onViewRaces,
  onOpenResults,
  seasonSummary = null,
  onOpenSummary,
}: Props) {
  const reduceMotion = useReducedMotion();
  // Правки уходят в PATCH /me сразу по «применить», поэтому локальной копии
  // полей больше нет: единственный источник правды — participant с сервера.
  const [editing, setEditing] = useState<EditKey | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  // Ошибка последнего сохранения, привязана к полю: {email: 'Некорректный email'}.
  const [saveError, setSaveError] = useState<{ key: EditKey; message: string } | null>(
    null,
  );
  // Текущее время фиксируем на монтировании — рендер должен оставаться чистым.
  const [now] = useState(() => Date.now());
  const { done, total: seasonTotal } = useSeasonProgress(results);

  // Предстоящий старт: ближайший будущий из своих регистраций, иначе общий ближайший.
  const upcoming = useMemo(() => {
    const mine = registeredEvents
      .filter((e) => new Date(e.date).getTime() >= now)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    return mine[0] ?? nearest;
  }, [registeredEvents, nearest, now]);
  // Своя регистрация на этот старт (если это не просто «ближайший старт серии»).
  const myReg = upcoming
    ? registrations.find((r) => r.eventId === upcoming.id && r.paymentStatus !== 'CANCELLED') ?? null
    : null;
  const [pickupOpen, setPickupOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const pickup = upcoming ? pickupLines(upcoming) : null;

  if (!participant) {
    return (
      <motion.main
        className="screen screen--tabbar pf"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3 }}
      >
        <Header />
        <div className="glass-card empty">
          <CalendarX2 className="empty__icon" size={44} strokeWidth={1.6} />
          <p className="empty__text">Вы ещё не зарегистрированы ни на один старт</p>
          <button type="button" className="btn-register" onClick={onViewRaces}>
            Посмотреть старты
            <ArrowRight size={18} strokeWidth={2.4} />
          </button>
        </div>
      </motion.main>
    );
  }

  const fullName = [participant.lastName, participant.firstName]
    .filter(Boolean)
    .join(" ")
    .trim();

  // Сохранённое значение поля — то, что лежит в профиле на сервере.
  const stored = (key: EditKey): string =>
    (key === 'birthDate'
      ? participant.birthDate
      : key === 'phone'
        ? participant.phone
        : participant.email) ?? '';

  const fields: { key: EditKey; label: string; value: string; type: string }[] = [
    {
      key: 'birthDate',
      label: 'Дата рождения',
      value: formatDob(participant.birthDate) || 'не указана',
      type: 'date',
    },
    { key: 'phone', label: 'Телефон', value: participant.phone ?? 'не указан', type: 'tel' },
    { key: 'email', label: 'Email', value: participant.email ?? 'не указан', type: 'email' },
  ];

  const startEdit = (key: EditKey) => {
    setDraft(stored(key));
    setSaveError(null);
    setEditing(key);
  };

  const cancelEdit = () => {
    setEditing(null);
    setSaveError(null);
  };

  /**
   * Проверки, которые видно без сервера: пустое поле и дата из будущего.
   * Остальное (формат email, длина телефона, возраст больше 120) решает
   * бэкенд — дублировать его правила здесь значит держать их в двух местах.
   */
  const localError = (key: EditKey, value: string): string | null => {
    if (value === '') {
      return key === 'birthDate'
        ? 'Укажите дату рождения'
        : key === 'phone'
          ? 'Укажите телефон'
          : 'Укажите email';
    }
    // now зафиксирован на монтировании (см. выше) — для проверки даты рождения
    // этой точности с запасом, а рендер остаётся чистым.
    if (key === 'birthDate' && new Date(value).getTime() > now) {
      return 'Дата рождения не может быть в будущем';
    }
    return null;
  };

  const commitEdit = async () => {
    if (!editing || saving) return;
    const key = editing;
    const value = draft.trim();

    // Ничего не поменялось — незачем ходить на сервер.
    if (value === stored(key)) {
      cancelEdit();
      return;
    }

    const local = localError(key, value);
    if (local) {
      setSaveError({ key, message: local });
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const { user } = await patchMe({ [key]: value });
      onUserUpdated(user);
      setEditing(null);
    } catch (err) {
      // У 400 от валидации есть текст под конкретное поле, у прочих ошибок
      // (сеть, 401, 500) — только общий; показываем то, что есть.
      const message =
        err instanceof ApiError
          ? (err.fields[key] ?? err.message)
          : 'Не удалось сохранить';
      setSaveError({ key, message });
    } finally {
      setSaving(false);
    }
  };

  const upcomingDate = upcoming ? new Date(upcoming.date) : null;
  const left = upcomingDate ? daysUntil(upcomingDate, now) : 0;
  const past = [...results].reverse(); // новые сверху

  return (
    <motion.main
      className="screen screen--tabbar pf"
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
    >
      <Header onBack={onViewRaces} />

      {seasonSummary && onOpenSummary && (
        <button type="button" className="ss-banner" onClick={onOpenSummary}>
          <span className="ss-banner__kicker">Сезон {seasonSummary.year} завершён</span>
          <span className="ss-banner__title">Ваши итоги сезона</span>
          <span className="ss-banner__go" aria-hidden="true">→</span>
        </button>
      )}

      {/* Аватар-иконка + имя */}
      <section className="pf-id">
        <span className="pf-id__avatar" aria-hidden="true">
          <PersonStanding size={52} strokeWidth={1.8} />
        </span>
        <h2 className="pf-id__name">{fullName}</h2>
      </section>

      {/* Редактируемые поля */}
      <section className="glass-card pf-fields">
        {fields.map((field) => {
          const error = saveError?.key === field.key ? saveError.message : null;
          const errorId = `pf-err-${field.key}`;
          return (
            <div className="pf-field" key={field.key}>
              <span className="pf-field__label">{field.label}</span>
              {editing === field.key ? (
                <input
                  className={`pf-field__input${error ? ' pf-field__input--error' : ''}`}
                  type={field.type}
                  value={draft}
                  autoFocus
                  disabled={saving}
                  aria-invalid={error !== null}
                  aria-describedby={error ? errorId : undefined}
                  onChange={(e) => setDraft(e.target.value)}
                  // Уход фокуса — то же «применить». Запрос уйдёт только если
                  // значение изменилось, поэтому лишних PATCH нет.
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitEdit();
                    if (e.key === 'Escape') cancelEdit();
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="pf-field__row"
                  onClick={() => startEdit(field.key)}
                  aria-label={`Изменить: ${field.label}`}
                >
                  <span className="pf-field__value">{field.value}</span>
                  <Pencil size={16} strokeWidth={2} />
                </button>
              )}
              {error && (
                <span className="pf-field__err" id={errorId} role="alert">
                  {error}
                </span>
              )}
              {saving && editing === field.key && (
                <span className="pf-field__hint">Сохраняем…</span>
              )}
            </div>
          );
        })}
      </section>

      {/* Ближайший старт участника */}
      {upcoming && upcomingDate && (
        <section className="hero-card pf-next">
          <span className="pf-next__label">Вам предстоит:</span>
          <FitTitle as="h3" className="pf-next__title u-display">
            {upcoming.title}
          </FitTitle>
          <div className="pf-next__meta">
            <span>{dateShort.format(upcomingDate)}</span>
            <span className="dot">•</span>
            <span>{upcoming.distance}</span>
            <span className="dot">•</span>
            <span>{timeFmt.format(upcomingDate)}</span>
          </div>

          <div className="pf-next__stats">
            {myReg && (
              <div className="pf-stat">
                <span className="pf-stat__label">Номер:</span>
                {/* Номер выдаётся при оплате; нет — ещё не оплачено или диапазон не задан. */}
                <span className="pf-stat__value u-display">{myReg.bibNumber ?? '—'}</span>
              </div>
            )}
            <div className="pf-stat">
              <span className="pf-stat__label">До старта:</span>
              <span className="pf-stat__value u-display">
                {left} {pluralDays(left)}
              </span>
            </div>
          </div>

          {myReg?.price && (
            <p className="pf-next__price">
              {myReg.price.discount > 0 ? (
                <>
                  <s>{myReg.price.base.toLocaleString('ru-RU')} ₸</s> −{myReg.price.discount.toLocaleString('ru-RU')} ₸
                  {myReg.price.promoCode ? ` (${myReg.price.promoCode})` : ''} ={' '}
                  <b>{myReg.price.total > 0 ? `${myReg.price.total.toLocaleString('ru-RU')} ₸` : 'бесплатно'}</b>
                </>
              ) : (
                <>Оплачено {myReg.price.total.toLocaleString('ru-RU')} ₸</>
              )}
              {myReg.seasonPassId !== null ? ' · абонемент' : ''}
            </p>
          )}

          {/* Билет с QR — показать волонтёру при получении стартового пакета (2026-11-27). */}
          {myReg && myReg.paymentStatus === 'PAID' && (
            myReg.pickedUpAt ? (
              <p className="pf-ticket__done">✓ Стартовый пакет получен {dateShort.format(new Date(myReg.pickedUpAt))}, {timeFmt.format(new Date(myReg.pickedUpAt))}</p>
            ) : (
              <TicketQr registrationId={myReg.id} code={myReg.qrCode} bib={myReg.bibNumber} />
            )
          )}

          {/* Карта трассы — те же карты, что на главной; выдача пакетов — из админки старта. */}
          <div className="pf-next__links">
            <button type="button" className="pf-link" aria-expanded={mapOpen} onClick={() => setMapOpen((v) => !v)}>
              <Map size={18} strokeWidth={2} />
              Карта старта
            </button>
            <button type="button" className="pf-link" aria-expanded={pickupOpen} onClick={() => setPickupOpen((v) => !v)}>
              <ShoppingBag size={18} strokeWidth={2} />
              Выдача старт. набора
            </button>
          </div>
          {mapOpen && (
            routeMapsOf(upcoming).length > 0 ? (
              <div className="pf-map">
                <RouteCarousel maps={routeMapsOf(upcoming)} title={upcoming.title} />
              </div>
            ) : (
              <div className="pf-pickup">
                <p>Карта трассы появится позже.</p>
              </div>
            )
          )}
          {pickupOpen && pickup && (
            <div className="pf-pickup">
              {pickup.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Рейтинг серии: свои баллы и место среди своего пола. */}
      {rating && (
        <section className="glass-card pf-rating">
          <div className="pf-rating__head">
            <h3 className="pf-series__title u-display">Рейтинг серии</h3>
            <span className="pf-rating__points">
              <b className="u-display">{rating.points}</b> {pointsCaption(rating.points)}
            </span>
          </div>
          <p className="pf-rating__place">
            {rating.place
              ? `${rating.place} место из ${rating.of} среди ${rating.gender === 'FEMALE' ? 'женщин' : 'мужчин'}`
              : 'Место появится после первого этапа с результатом'}
          </p>
        </section>
      )}

      {/* Трекер серии */}
      <section className="glass-card pf-series">
        <div className="pf-series__head">
          <h3 className="pf-series__title u-display">Серия 5&5</h3>
          <span className="pf-series__count">
            {done} из {seasonTotal}
          </span>
        </div>
        <div
          className="pf-progress"
          role="img"
          aria-label={`Пройдено ${done} из ${seasonTotal} стартов сезона`}
        >
          {Array.from({ length: seasonTotal }, (_, i) => (
            <span
              key={i}
              className={`pf-progress__seg${i < done ? ' pf-progress__seg--on' : ''}`}
            />
          ))}
        </div>
        <p className="pf-series__text">
          {seasonTotal === 1 ? 'Пробегите этап' : `Пробегите все ${seasonTotal} ${pluralStages(seasonTotal)}`} и соберите звезду целиком
        </p>
      </section>

      {/* Пройденные старты — только те, кому организатор внёс результат.
          Пока таких нет, секции нет вовсе: пустой заголовок ни о чём. */}
      {past.length > 0 && (
        <>
          <p className="pf-section-label">Пройдено:</p>
          <section className="pf-past">
            {past.map((race) => (
              <article
                className="glass-card pf-past__item"
                key={race.eventId}
                role={race.slug && onOpenResults ? 'button' : undefined}
                tabIndex={race.slug && onOpenResults ? 0 : undefined}
                onClick={() => race.slug && onOpenResults?.(race.slug)}
                onKeyDown={(e) => e.key === 'Enter' && race.slug && onOpenResults?.(race.slug)}
              >
                <div className="pf-past__main">
                  <FitTitle as="h4" className="pf-past__title u-display">
                    {race.title}
                  </FitTitle>
                  <span className="pf-past__date">{race.date}</span>
                </div>
                <div className="pf-past__result">
                  <span className="pf-past__time num">{race.time}</span>
                  <span className="pf-past__place">{race.place} место</span>
                </div>
                {race.diploma && <DiplomaButtons token={race.diploma} />}
              </article>
            ))}
          </section>
        </>
      )}

      <div className="pf-links">
        {/* Поддержка — в боте (lib/support на бэке): частые вопросы и вопрос команде. */}
        <a
          href={BOT_ASK_LINK}
          target="_blank"
          rel="noreferrer"
          className="pf-link pf-link--ink"
          onClick={(e) => {
            if (openBotAsk()) e.preventDefault();
          }}
        >
          <MessageCircleQuestion size={20} strokeWidth={2} />
          Задать вопрос
        </a>
        {/* TODO: заглушка — истории платежей на бэкенде пока нет. */}
        <button type="button" className="pf-link pf-link--ink">
          <Ticket size={20} strokeWidth={2} />
          История платежей
        </button>
        <DocLink doc="oferta" className="pf-link pf-link--ink">
          <FileText size={20} strokeWidth={2} />
          Оферта и правила
        </DocLink>
        <DocLink doc="privacy" className="pf-link pf-link--ink">
          <ShieldCheck size={20} strokeWidth={2} />
          Обработка персональных данных
        </DocLink>
      </div>
    </motion.main>
  );
}

export default ProfileScreen;
