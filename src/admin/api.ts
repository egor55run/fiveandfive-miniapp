// Клиент админского API. Авторизация — httpOnly cookie, поставленная
// POST /admin/session; в JS токена нет и достать его нельзя.
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export class AdminApiError extends Error {
  status: number;
  reason?: string;
  /** Ошибки по полям формы (ответ 400 с reason=validation). */
  fields?: Record<string, string>;
  constructor(status: number, message: string, reason?: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.reason = reason;
    this.fields = fields;
  }
}

export const isUnauthorized = (err: unknown) =>
  err instanceof AdminApiError && (err.status === 401 || err.status === 403);

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { method = 'GET', body } = init;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      // Cookie сессии обязана уйти вместе с запросом.
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string; fields?: Record<string, string> };
    throw new AdminApiError(
      res.status,
      obj.error ?? `Ошибка ${res.status}`,
      obj.reason,
      obj.fields,
    );
  }
  return data as T;
}

// ---------- Вход ----------

export type AdminSection = 'pickup' | 'participants' | 'events' | 'results' | 'broadcasts' | 'finance' | 'settings';
export type AdminInfo = {
  telegramId: string;
  firstName?: string | null;
  username?: string | null;
  /** Из /admin/me (2026-11-27): владелец и разделы, к которым есть доступ. */
  owner?: boolean;
  sections?: AdminSection[];
  name?: string | null;
};

/** Payload, который Telegram Login Widget отдаёт в колбэк. */
export type WidgetPayload = Record<string, string | number>;

export const loginWithWidget = (payload: WidgetPayload) =>
  request<{ admin: AdminInfo; via: string; expiresAt: string }>('/admin/session', {
    method: 'POST',
    body: payload,
  });

/** Вход изнутри Telegram: тот же эндпоинт, но личность из initData. */
export async function loginWithInitData(initData: string) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/session`, {
      method: 'POST',
      headers: { Authorization: `tma ${initData}` },
      credentials: 'same-origin',
    });
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string };
    throw new AdminApiError(res.status, obj.error ?? `Ошибка ${res.status}`, obj.reason);
  }
  return data as { admin: AdminInfo; via: string };
}

export const getAdminMe = () => request<{ admin: AdminInfo }>('/admin/me');
export const logout = () => request<{ ok: true }>('/admin/session', { method: 'DELETE' });

// ---------- Старты ----------

export type SeasonOption = {
  id: number;
  title: string;
  year: number;
  price: number;
  isActive: boolean;
  /** Как задано в админке; null — вместе с регистрацией на первый старт. */
  salesClosesAtCustom: string | null;
  /** Итоговая дата закрытия продажи абонемента. */
  salesClosesAt: string | null;
  salesOpen: boolean;
  firstEventDate: string | null;
};

export const updateSeason = (
  id: number,
  body: { price?: number; salesClosesAt?: string | null },
) =>
  request<SeasonOption>(`/admin/seasons/${id}`, { method: 'PATCH', body });

export type AdminDistance = {
  id: number;
  label: string;
  slotsTotal: number;
  slotsTaken: number;
  slotsLeft: number;
  price: number;
  seasonPass: boolean;
  /** Дистанция из справочника (3 км, 5 км…). */
  catalogId: number;
  /** Диапазон стартовых номеров; null — номера не выдаются. */
  bibFrom: number | null;
  bibTo: number | null;
};

/** Выдача пакетов: место, адрес, даты и часы. */
export type PickupInfo = {
  place: string | null;
  address: string | null;
  comment: string | null;
  slots: { startsAt: string; endsAt: string }[];
  configured: boolean;
};

export type EventTheme = { bgUrl: string | null; logoUrl: string | null; accent: string | null };

export type AdminEvent = {
  id: number;
  title: string;
  date: string;
  location: string;
  distance: string;
  slotsTotal: number;
  slotsTaken: number;
  slotsLeft: number;
  price: number;
  /** Дистанции; distance / slots* / price выше — сводка по ним. */
  distances: AdminDistance[];
  /** Первая карта трассы (путь относительно корня API) или null. */
  routeImageUrl: string | null;
  /** Все карты трасс по порядку. */
  routeMaps: AdminRouteMap[];
  /** Адрес страницы на сайте: /starty/<slug>. */
  slug: string | null;
  program: string | null;
  /** Комментарий к выдаче пакетов (раньше — «время и место»). */
  packetPickupInfo: string | null;
  pickup: PickupInfo;
  theme: EventTheme | null;
  /** Резерв номеров: автоматически не выдаются. */
  bibReserves: { bibFrom: number; bibTo: number; note: string | null }[];
  /** Что не заполнено — показывается в списке стартов. */
  warnings: string[];
  paidWithoutBib: number;
  /** Путь к PDF Положения относительно корня API, или null. */
  regulationsUrl: string | null;
  /** Когда закрывается регистрация — итоговая дата (заданная или за 7 дней до старта). */
  registrationClosesAt: string;
  /** Как задано в админке; null — по умолчанию. */
  registrationClosesAtCustom: string | null;
  createdAt: string;
  season: { id: number; title: string; year: number } | null;
  /** Номер этапа серии (у старта с сезоном). */
  stageNumber: number | null;
  /** «Регистрация на этот старт открыта». */
  registrationEnabled: boolean;
  /** «Показывать на сайте и в приложении». */
  visible: boolean;
  /** Что сейчас видят участники в записи на старт. */
  registrationStatus: 'open' | 'hidden' | 'past' | 'deadline' | 'full' | 'event_off' | 'global_off' | 'no_payment';
  /** manual — добавленные вручную без оплаты, в paid не входят. */
  registrations: { total: number; pending: number; paid: number; manual: number; cancelled: number };
  resultsCount: number;
};

export type EventInput = {
  title: string;
  date: string; // ISO
  location: string;
  stageNumber?: number | null;
  registrationEnabled?: boolean;
  visible?: boolean;
  cutoffText?: string | null;
  venueText?: string | null;
  packText?: string | null;
  storageText?: string | null;
  awardsText?: string | null;
  ageText?: string | null;
  /** Дистанции целиком, в нужном порядке: с id — правка, без — новая. */
  distances: {
    id?: number;
    label: string;
    slotsTotal: number;
    price: number;
    seasonPass: boolean;
    bibFrom: number | null;
    bibTo: number | null;
  }[];
  seasonId: number | null;
  /** ISO или null — по умолчанию за 7 дней до старта. */
  registrationClosesAt: string | null;
  /** null — сервер составит из названия и года. */
  slug: string | null;
  program: string | null;
  packetPickupInfo: string | null;
  pickupPlace: string | null;
  pickupAddress: string | null;
  pickupSlots: { startsAt: string; endsAt: string }[];
  bibReserves: { bibFrom: number; bibTo: number; note: string | null }[];
  /** Цвет меняет ThemeEditor; форма старта его не трогает. */
  themeAccent?: string | null;
};

export const getSeasons = () => request<SeasonOption[]>('/admin/seasons');
export const getEvents = () => request<AdminEvent[]>('/admin/events');
export const createEvent = (input: EventInput) =>
  request<AdminEvent>('/admin/events', { method: 'POST', body: input });
export const updateEvent = (id: number, input: Partial<EventInput>) =>
  request<AdminEvent>(`/admin/events/${id}`, { method: 'PATCH', body: input });
export const deleteEvent = (id: number, force = false) =>
  request<{ ok: true; deleted: { registrations: number; results: number } }>(
    `/admin/events/${id}${force ? '?force=1' : ''}`,
    { method: 'DELETE' },
  );

// ---------- Карта трассы ----------

/** Что принимает сервер (проверяет по содержимому файла, а не по этим строкам). */
export const ROUTE_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
export const ROUTE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Абсолютная ссылка на загруженный файл: в БД лежит путь без домена. */
export const assetUrl = (path: string) => `${API_URL}${path}`;

/** Карта трассы старта: путь к файлу относительно корня API и подпись. */
export type AdminRouteMap = { id: number; url: string; caption: string };

/** Ответ правок карт — старт (как в GET /events), из него нужны только карты. */
export type RouteMapsResult = { id: number; routeImageUrl: string | null; routeMaps: AdminRouteMap[] };

/**
 * Добавить карту трассы в конец списка. Идёт не через request(): тело здесь
 * multipart, а не JSON, и Content-Type должен поставить сам браузер — вместе с
 * boundary. Подпись — в адресе (?caption=).
 */
export async function addRouteMap(eventId: number, file: File, caption: string): Promise<RouteMapsResult> {
  const body = new FormData();
  body.append('file', file);

  let res: Response;
  try {
    res = await fetch(
      `${API_URL}/admin/events/${eventId}/route-maps?caption=${encodeURIComponent(caption)}`,
      { method: 'POST', credentials: 'same-origin', body },
    );
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string };
    // 413 без JSON — это nginx, а не наш обработчик: у него свой лимит на тело
    // запроса (client_max_body_size), и до бэкенда файл не дошёл.
    if (res.status === 413 && !obj.error) {
      throw new AdminApiError(
        413,
        'Файл отклонён веб-сервером как слишком большой. Уменьшите картинку или поднимите client_max_body_size в nginx.',
        'nginx_limit',
      );
    }
    throw new AdminApiError(res.status, obj.error ?? `Ошибка ${res.status}`, obj.reason);
  }
  return data as RouteMapsResult;
}

/** Фон или логотип оформления старта (JPG/PNG/WebP до 5 МБ). */
export async function uploadTheme(eventId: number, kind: 'bg' | 'logo', file: File): Promise<AdminEvent> {
  const body = new FormData();
  body.append('file', file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/events/${eventId}/theme/${kind}`, { method: 'POST', credentials: 'same-origin', body });
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string };
    throw new AdminApiError(res.status, obj.error ?? `Ошибка ${res.status}`, obj.reason);
  }
  return data as AdminEvent;
}

export const deleteTheme = (eventId: number, kind: 'bg' | 'logo') =>
  request<AdminEvent>(`/admin/events/${eventId}/theme/${kind}`, { method: 'DELETE' });

/** Порядок и подписи карт: все карты старта в нужном порядке. */
export const updateRouteMaps = (eventId: number, maps: { id: number; caption: string }[]) =>
  request<RouteMapsResult>(`/admin/events/${eventId}/route-maps`, { method: 'PUT', body: { maps } });

/** Убрать карту. */
export const deleteRouteMap = (eventId: number, mapId: number) =>
  request<RouteMapsResult>(`/admin/events/${eventId}/route-maps/${mapId}`, { method: 'DELETE' });

/** Положение — PDF до 7 МБ (backend/src/lib/regulations.ts). */
export const REGULATIONS_MAX_BYTES = 7 * 1024 * 1024;

export async function uploadRegulations(eventId: number, file: File): Promise<AdminEvent> {
  const body = new FormData();
  body.append('file', file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/events/${eventId}/regulations`, {
      method: 'POST',
      credentials: 'same-origin',
      body,
    });
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string };
    // 413 без JSON — это лимит nginx (8 МБ), до бэкенда файл не дошёл.
    if (res.status === 413 && !obj.error) {
      throw new AdminApiError(413, 'Файл больше 8 МБ — веб-сервер его не принял', 'nginx_limit');
    }
    throw new AdminApiError(res.status, obj.error ?? `Ошибка ${res.status}`, obj.reason);
  }
  return data as AdminEvent;
}

/** Убрать Положение со страницы старта. */
export const deleteRegulations = (eventId: number) =>
  request<AdminEvent>(`/admin/events/${eventId}/regulations`, { method: 'DELETE' });

// ---------- Сообщение о новом старте ----------

export type AnnouncementRun = {
  running: boolean;
  total: number;
  done: number;
  sent: number;
  blocked: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AnnouncementInfo = {
  /** Текст сообщения — HTML Telegram (собирает сервер). */
  text: string;
  button: { text: string };
  stats: { audience: number; pending: number; sent: number; blocked: number; failed: number };
  run: AnnouncementRun | null;
  /** Старт уже прошёл — рассылка недоступна. */
  started: boolean;
};

export const getAnnouncement = (eventId: number) =>
  request<AnnouncementInfo>(`/admin/events/${eventId}/announcement`);

export const startAnnouncement = (eventId: number) =>
  request<{ run: AnnouncementRun }>(`/admin/events/${eventId}/announcement`, { method: 'POST', body: {} });

// ---------- Участники ----------

export type PaymentStatus = 'PENDING' | 'PAID' | 'CANCELLED';

export type Participant = {
  registrationId: number;
  userId: number;
  lastName: string | null;
  firstName: string;
  phone: string | null;
  email: string | null;
  age: number | null;
  gender: 'MALE' | 'FEMALE' | null;
  /** yyyy-mm-dd или null. */
  birthDate: string | null;
  /** Полных лет на день этого старта; null — дата рождения неизвестна. */
  ageOnStart: number | null;
  telegramId: string | null;
  username: string | null;
  paymentStatus: PaymentStatus;
  /** Добавлен администратором без оплаты (партнёр, волонтёр). */
  manual: boolean;
  manualNote: string | null;
  distanceId: number | null;
  /** Название дистанции участника («5 км»). */
  distance: string | null;
  qrCode: string | null;
  seasonPassId: number | null;
  /** Стартовый номер; у абонемента — общий на сезон. */
  bibNumber: number | null;
  /** Цена, скидка, итог; pass — цена абонемента целиком. */
  price: { base: number; discount: number; total: number; promoCode: string | null; pass: boolean } | null;
  /** Оформлен возврат: запись CANCELLED, в списке — «Возврат». */
  refund: { at: string; percent: number | null; amount: number; confirmed: boolean } | null;
  /** Возврат через ApiPay в работе или не прошёл. */
  refundRequest: { id: number; status: RefundRequestStatus; amount: number; at: string; error: string | null } | null;
  registeredAt: string;
  result: { id: number; finishTime: number | null; place: number | null; status: ResultStatus } | null;
};

export type ParticipantsResponse = {
  event: { id: number; title: string; date: string };
  distances: AdminDistance[];
  participants: Participant[];
};

export const getParticipants = (eventId: number) =>
  request<ParticipantsResponse>(`/admin/events/${eventId}/participants`);

export const setPaymentStatus = (registrationId: number, paymentStatus: PaymentStatus) =>
  request<{
    registrationId: number;
    paymentStatus: PaymentStatus;
    bibNumber: number | null;
    /** 'kept' — выдача пакетов началась, номер остался за записью. */
    bibNote: 'released' | 'kept' | 'none' | number | null;
    slotsChanged: number;
    event: { id: number; slotsTaken: number; slotsTotal: number; slotsLeft: number } | null;
  }>(`/admin/registrations/${registrationId}`, { method: 'PATCH', body: { paymentStatus } });

/** Данные участника для правки и добавления вручную. */
export type ParticipantInput = {
  lastName: string;
  firstName: string;
  birthDate: string; // yyyy-mm-dd
  gender: 'MALE' | 'FEMALE';
  phone: string;
  email: string;
  distanceId: number;
  /** Только при добавлении: «партнёр», «волонтёр»… */
  note?: string;
};

export const updateParticipant = (registrationId: number, input: ParticipantInput) =>
  request<{ changed: boolean }>(`/admin/registrations/${registrationId}/participant`, { method: 'PATCH', body: input });

export const addParticipant = (eventId: number, input: ParticipantInput) =>
  request<{ registrationId: number }>(`/admin/events/${eventId}/participants`, { method: 'POST', body: input });

export type AuditEntry = {
  id: number;
  at: string;
  admin: string;
  action:
    | 'participant.update'
    | 'participant.create'
    | 'registration.status'
    | 'registration.refund'
    | 'registration.bib'
    | 'result.update'
    | 'result.import'
    | 'result.publish'
    | 'user.merge';
  registrationId: number | null;
  subject: string;
  changes: Record<string, [string | null, string | null]>;
};

// ---------- Возвраты (оферта, п. 5.1 и 5.3) ----------

export type RefundPercent = 100 | 50 | 0;

export type RefundStage = {
  registrationId: number;
  eventId: number;
  eventTitle: string;
  eventDate: string;
  base: number;
  refundable: boolean;
  note: string | null;
  suggested: RefundPercent;
  daysLeft: number;
  rule: string;
  /** Выдача пакетов на этом старте уже началась: по оферте возврата нет, номер останется. */
  pickupStarted: boolean;
  bibNumber: number | null;
};

export type RefundRequestStatus = 'SENDING' | 'PENDING' | 'COMPLETED' | 'FAILED' | 'UNCERTAIN' | 'DISMISSED';

export type RefundPreview = {
  kind: 'single' | 'pass';
  subject: string;
  paymentId: number;
  paid: number;
  alreadyRefunded: number;
  providerRefunded: number;
  seasonPassId: number | null;
  /** Возврат через API возможен: ApiPay подключён и у оплаты есть счёт. */
  viaApi: boolean;
  stages: RefundStage[];
};

export const getRefundPreview = (registrationId: number) =>
  request<RefundPreview>(`/admin/registrations/${registrationId}/refund`);

export const applyRefund = (
  registrationId: number,
  body: { stages: { registrationId: number; percent: RefundPercent }[]; wholePass: boolean },
) =>
  request<{
    total: number;
    stages: number;
    totalText: string;
    mode: 'api' | 'zero';
    status: RefundRequestStatus | null;
    requestId: number | null;
    error: string | null;
  }>(`/admin/registrations/${registrationId}/refund`, {
    method: 'POST',
    body,
  });

/** «Повторить» возврат, который не прошёл. */
export const retryRefund = (requestId: number) =>
  request<{ status: RefundRequestStatus; error: string | null }>(`/admin/refund-requests/${requestId}/retry`, { method: 'POST', body: {} });

/** «Убрать» неудачную попытку, чтобы оформить возврат заново. */
export const dismissRefund = (requestId: number) =>
  request<{ ok: true }>(`/admin/refund-requests/${requestId}/dismiss`, { method: 'POST', body: {} });

/** Ручная смена номера — на этом старте. */
export const setBib = (registrationId: number, bib: number | null) =>
  request<{ bibNumber: number | null; registrations: number }>(`/admin/registrations/${registrationId}/bib`, {
    method: 'PATCH',
    body: { bib },
  });

/** Выдать номера оплаченным без номера (после того как задали диапазоны). */
export const assignBibs = (eventId: number) =>
  request<{ assigned: number; missing: number }>(`/admin/events/${eventId}/assign-bibs`, { method: 'POST', body: {} });

// ---------- Промокоды ----------

export type PromoRedemption = {
  id: number;
  at: string;
  who: string;
  username: string | null;
  telegramId: string | null;
  target: string;
  base: number;
  discount: number;
  total: number;
  status: 'HELD' | 'USED' | 'RELEASED';
};

export type PromoCode = {
  id: number;
  code: string;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
  eventId: number | null;
  event: { id: number; title: string; date: string } | null;
  active: boolean;
  note: string | null;
  createdAt: string;
  used: number;
  redemptions: PromoRedemption[];
};

export type PromoInput = Pick<PromoCode, 'code' | 'kind' | 'value' | 'maxUses' | 'validFrom' | 'validUntil' | 'eventId' | 'active' | 'note'>;

export const getPromoCodes = () => request<PromoCode[]>('/admin/promo-codes');
export const createPromoCode = (input: PromoInput) =>
  request<{ id: number }>('/admin/promo-codes', { method: 'POST', body: input });
export const updatePromoCode = (id: number, input: PromoInput) =>
  request<{ id: number }>(`/admin/promo-codes/${id}`, { method: 'PATCH', body: input });

export const getAudit = (eventId: number) => request<AuditEntry[]>(`/admin/events/${eventId}/audit`);

// ---------- Результаты и рейтинг ----------

export type ResultStatus = 'FINISHED' | 'DNF' | 'DNS' | 'DSQ';

export type ResultRow = {
  id: number;
  userId: number;
  lastName: string | null;
  firstName: string;
  username: string | null;
  gender: 'MALE' | 'FEMALE' | null;
  bib: number | null;
  /** Дистанция результата: места и публикация — по дистанциям. */
  eventDistanceId: number | null;
  status: ResultStatus;
  /** Время от выстрела, секунды; null — не финишировал. */
  finishTime: number | null;
  place: number | null;
  /** Место среди своего пола — зачёт рейтинга. */
  genderPlace: number | null;
  points: number;
  recordedAt: string;
};

export type ResultsEventInfo = {
  id: number;
  title: string;
  date: string;
  distance: string;
  seriesStage: boolean;
  /** Публикация и окно протестов по каждой дистанции. */
  distances: { id: number; label: string; resultsPublishedAt: string | null; protestUntil: string | null; results: number }[];
  resultsPublishedAt: string | null;
  /** До какого момента окно протестов; null — не опубликовано. */
  protestUntil: string | null;
};

export type ResultsResponse = { event: ResultsEventInfo; results: ResultRow[] };

export const getResults = (eventId: number) => request<ResultsResponse>(`/admin/events/${eventId}/results`);

/** Место и баллы считает сервер. force — правка после окна протестов. */
export const putResult = (
  eventId: number,
  body: { userId: number; status: ResultStatus; finishTime: number | null; force?: boolean },
) => request<ResultsResponse>(`/admin/events/${eventId}/results`, { method: 'PUT', body });

export const deleteResult = (resultId: number, force = false) =>
  request<ResultsResponse>(`/admin/results/${resultId}${force ? '?force=1' : ''}`, { method: 'DELETE' });

export type ImportPreview = {
  matched: { bib: number; name: string; status: ResultStatus; finishTime: number | null }[];
  unknown: number[];
  /** Номера участников других дистанций старта (файл одной дистанции). */
  otherDistance?: number[];
  duplicates: number[];
  missing: { bib: number | null; name: string }[];
  warnings: string[];
};

/** Файл хронометража: dryRun — только предпросмотр. */
export const importResults = (eventId: number, body: { csv: string; dryRun: boolean; missingAsDns: boolean; force?: boolean; distanceId?: number }) =>
  request<{ preview: ImportPreview; results?: ResultRow[]; event?: ResultsEventInfo }>(`/admin/events/${eventId}/results/import`, {
    method: 'POST',
    body,
  });

export const publishResults = (eventId: number, distanceId?: number) =>
  request<{ event: ResultsEventInfo }>(`/admin/events/${eventId}/results/publish`, { method: 'POST', body: distanceId ? { distanceId } : {} });
export const unpublishResults = (eventId: number, distanceId?: number) =>
  request<{ event: ResultsEventInfo }>(`/admin/events/${eventId}/results/unpublish`, { method: 'POST', body: distanceId ? { distanceId } : {} });

// ---------- Двойники ----------

export type DuplicateCandidate = {
  userId: number;
  name: string;
  phone: string | null;
  email: string | null;
  birthDate: string | null;
  telegram: boolean;
  username: string | null;
  events: string[];
};

export const getDuplicates = (userId: number) => request<DuplicateCandidate[]>(`/admin/users/${userId}/duplicates`);
export const mergeUsers = (intoUserId: number, fromUserId: number) =>
  request<{ moved: Record<string, number> }>('/admin/users/merge', { method: 'POST', body: { intoUserId, fromUserId } });

// ---------- Подписка «Узнать об открытии» ----------

export type OpeningInfo = {
  stats: {
    active: number;
    pending: number;
    sent: number;
    blocked: number;
    failed: number;
    unsubscribed: number;
  };
  broadcast: {
    running: boolean;
    total: number;
    done: number;
    sent: number;
    blocked: number;
    failed: number;
    startedAt: string | null;
    finishedAt: string | null;
  };
  defaultText: string;
  registrationOpen: boolean;
};

export const getOpeningSubscribers = () => request<OpeningInfo>('/admin/opening-subscribers');

export const startOpeningBroadcast = (text: string) =>
  request<{ broadcast: OpeningInfo['broadcast'] }>('/admin/opening-subscribers/broadcast', {
    method: 'POST',
    body: { text },
  });

// ---------- Рассылки ----------

export type BroadcastAudience = 'ALL' | 'EVENT' | 'PASS' | 'NO_REG';

export type BroadcastStats = {
  total: number;
  pending: number;
  sent: number;
  blocked: number;
  unreachable: number;
  failed: number;
  skipped: number;
};

export type Broadcast = {
  id: number;
  /** HTML Telegram, уже очищенный сервером. */
  text: string;
  length: number;
  photoUrl: string | null;
  buttonKind: 'url' | 'app' | null;
  buttonText: string | null;
  buttonUrl: string | null;
  audience: BroadcastAudience;
  eventId: number | null;
  status: 'DRAFT' | 'SENDING' | 'DONE' | 'CANCELLED';
  testedAt: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Что мешает отправить черновик (null — всё в порядке). */
  problem: string | null;
  stats: BroadcastStats | null;
};

export type BroadcastDraft = {
  text: string;
  buttonKind: 'url' | 'app' | null;
  buttonText: string | null;
  buttonUrl: string | null;
  audience: BroadcastAudience;
  eventId: number | null;
};

export const getBroadcasts = () =>
  request<{ broadcasts: Broadcast[]; events: { id: number; title: string; date: string }[] }>('/admin/broadcasts');

export const getBroadcastAudience = (audience: BroadcastAudience, eventId: number | null) =>
  request<{ count: number }>(`/admin/broadcasts/audience?audience=${audience}${eventId ? `&eventId=${eventId}` : ''}`);

export const createBroadcast = (draft: BroadcastDraft) =>
  request<Broadcast>('/admin/broadcasts', { method: 'POST', body: draft });

export const updateBroadcast = (id: number, draft: BroadcastDraft) =>
  request<Broadcast>(`/admin/broadcasts/${id}`, { method: 'PATCH', body: draft });

export const deleteBroadcast = (id: number) => request<{ ok: true }>(`/admin/broadcasts/${id}`, { method: 'DELETE' });

export const deleteBroadcastPhoto = (id: number) =>
  request<Broadcast>(`/admin/broadcasts/${id}/photo`, { method: 'DELETE' });

export const testBroadcast = (id: number) => request<Broadcast>(`/admin/broadcasts/${id}/test`, { method: 'POST' });

export const sendBroadcast = (id: number) => request<Broadcast>(`/admin/broadcasts/${id}/send`, { method: 'POST' });

export const cancelBroadcast = (id: number) => request<Broadcast>(`/admin/broadcasts/${id}/cancel`, { method: 'POST' });

/** Картинка рассылки (JPG/PNG/WebP до 5 МБ) — multipart, как карты трасс. */
export async function uploadBroadcastPhoto(id: number, file: File): Promise<Broadcast> {
  const body = new FormData();
  body.append('file', file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/broadcasts/${id}/photo`, { method: 'POST', credentials: 'same-origin', body });
  } catch {
    throw new AdminApiError(0, 'Не удалось связаться с сервером');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = (data ?? {}) as { error?: string; reason?: string };
    throw new AdminApiError(res.status, obj.error ?? `Ошибка ${res.status}`, obj.reason);
  }
  return data as Broadcast;
}

// ---------- Настройки ----------

export type AdminSettings = {
  pricesPublic: boolean;
  registrationOpen: boolean;
  registrationOpenedAt: string | null;
  invoiceDailyLimit: number;
  invoiceDailyWarn: number;
  emailDailyLimit: number;
  /** Подключена ли оплата Kaspi (ApiPay) — без неё регистрация не откроется. */
  paymentConfigured: boolean;
  /** Что на самом деле видят участники. */
  registrationEffective: boolean;
  invoicesToday: number;
};

export const getAdminSettings = () => request<AdminSettings>('/admin/settings');

export const updateAdminSettings = (
  patch: Partial<Pick<AdminSettings, 'pricesPublic' | 'registrationOpen' | 'invoiceDailyLimit' | 'invoiceDailyWarn' | 'emailDailyLimit'>>,
) => request<AdminSettings>('/admin/settings', { method: 'PATCH', body: patch });

export type FaqItem = { id: string; q: string; a: (string | { list: string[] })[] };

export const getFaq = () => request<{ items: FaqItem[]; custom: boolean }>('/admin/faq');

export const saveFaq = (items: FaqItem[]) => request<{ items: FaqItem[]; custom: boolean }>('/admin/faq', { method: 'PUT', body: { items } });

// ---------- Финансы (только просмотр) ----------

export type FinanceReport = {
  paid: { amount: number; count: number; single: { amount: number; count: number } };
  passes: { amount: number; count: number };
  refunds: {
    amount: number;
    count: number;
    byPercent: Record<'100' | '50' | '0' | 'other', { amount: number; count: number }>;
    unassigned: { amount: number; count: number };
  };
  cancellations: { unpaidInvoices: { EXPIRED: number; CANCELLED: number; FAILED: number }; cancelledWithoutRefund: number };
  revenue: number;
  chart: { day: string; amount: number; count: number; refunds: number }[];
  fill: {
    eventId: number;
    title: string;
    date: string;
    total: number;
    taken: number;
    paid: number;
    distances: { label: string; total: number; taken: number; paid: number }[];
  }[];
  promos: { code: string; kind: string; value: number; uses: number; discount: number }[];
  csv: {
    date: string;
    type: 'Оплата' | 'Возврат';
    participant: string;
    telegram: string;
    event: string;
    distance: string;
    kind: string;
    amount: number;
    share: number | null;
    discount: number | null;
    promoCode: string | null;
    percent: number | null;
    status: string;
    invoice: string;
  }[];
};

export function getFinance(f: { scope: 'all' | 'season' | 'event'; seasonId: number | null; eventId: number | null; from: string | null; to: string | null }) {
  const q = new URLSearchParams({ scope: f.scope });
  if (f.scope === 'season' && f.seasonId) q.set('seasonId', String(f.seasonId));
  if (f.scope === 'event' && f.eventId) q.set('eventId', String(f.eventId));
  if (f.from) q.set('from', f.from);
  if (f.to) q.set('to', f.to);
  return request<FinanceReport>(`/admin/finance?${q.toString()}`);
}

// ---------- Итоги сезона ----------

export type SeasonSummaryStatus = {
  seasonId: number;
  year: number;
  title: string;
  publishedAt: string | null;
  readiness: { ready: boolean; reason: string | null; stagesPublished: number; stagesTotal: number; protestUntil: string | null };
  messages: { recipients: number; sent: number; failed: number } | null;
};

export const getSeasonSummaryStatus = (seasonId: number) => request<SeasonSummaryStatus>(`/admin/seasons/${seasonId}/summary`);
export const publishSeasonSummary = (seasonId: number) =>
  request<{ recipients: number; republished: boolean }>(`/admin/seasons/${seasonId}/summary`, { method: 'POST', body: {} });

// ---------- Выдача стартовых пакетов (2026-11-27) ----------

export type PickupCard = {
  registrationId: number;
  event: { id: number; title: string; date: string };
  bib: number | null;
  name: string;
  gender: 'MALE' | 'FEMALE' | null;
  phone: string | null;
  distance: string | null;
  age: number | null;
  needsParentConsent: boolean;
  seasonPass: boolean;
  status: string;
  refunded: boolean;
  pickedUpAt: string | null;
  pickedUpBy: string | null;
};
export type PickupRow = {
  registrationId: number;
  bib: number | null;
  name: string;
  phone: string | null;
  distance: string | null;
  needsParentConsent: boolean;
  pickedUpAt: string | null;
  pickedUpBy: string | null;
};
export type PickupSummary = { event: { id: number; title: string; date: string }; total: number; issued: number; rows: PickupRow[] };

export const getPickup = (eventId: number) => request<PickupSummary>(`/admin/pickup/${eventId}`);
export const searchPickup = (eventId: number, q: string) => request<PickupCard[]>(`/admin/pickup/${eventId}/search?q=${encodeURIComponent(q)}`);
export const scanPickup = (code: string) => request<PickupCard>(`/admin/pickup/scan?code=${encodeURIComponent(code)}`);
export const issuePickup = (registrationId: number) => request<PickupCard>(`/admin/pickup/${registrationId}/issue`, { method: 'POST', body: {} });
export const undoPickup = (registrationId: number) => request<PickupCard>(`/admin/pickup/${registrationId}/undo`, { method: 'POST', body: {} });

// ---------- Админы и журнал (2026-11-27, только владелец) ----------

export type AdminListItem = { id: number; telegramId: string; name: string; username: string | null; sections: AdminSection[]; createdAt: string };
export type AdminsResponse = {
  sections: { id: AdminSection; label: string }[];
  owners: { telegramId: string; name: string }[];
  admins: AdminListItem[];
};
export const getAdmins = () => request<AdminsResponse>('/admin/admins');
export const addAdmin = (body: { account: string; name?: string; sections: AdminSection[] }) => request<{ id: number }>('/admin/admins', { method: 'POST', body });
export const updateAdmin = (id: number, body: { name?: string; sections?: AdminSection[] }) => request<{ ok: true }>(`/admin/admins/${id}`, { method: 'PATCH', body });
export const removeAdmin = (id: number) => request<{ ok: true }>(`/admin/admins/${id}`, { method: 'DELETE' });

export type JournalEntry = {
  id: number;
  at: string;
  admin: { telegramId: string; name: string };
  action: string;
  event: string | null;
  subject: string;
  changes: Record<string, [string | null, string | null]>;
};
export const getJournal = (q: { admin?: string; before?: number }) => {
  const p = new URLSearchParams({ limit: '100' });
  if (q.admin) p.set('admin', q.admin);
  if (q.before) p.set('before', String(q.before));
  return request<JournalEntry[]>(`/admin/journal?${p.toString()}`);
};
