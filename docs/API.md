# HTTP API v2

JSON-суммы на входе — строки, USDT до 6 знаков; GEL в поручении выплаты — целые тетри. Cookie не используются.

| Метод | Путь | Назначение / защита |
|---|---|---|
| GET | /api/config | Публичные параметры и демонстрационные сценарии |
| POST | /api/quotes | `{ "amount":"100" }` → комиссия, GEL |
| POST | /api/orders | Создание; Idempotency-Key |
| GET | /api/orders/:id | Bearer accessToken; без правильного токена — 404 |
| GET | /api/demo/orders | X-Demo-Key; панель 3001, все заявки и события переводов |
| POST | /api/webhooks/aml | HMAC-SHA256 сырого тела в X-Signature |
| POST | /api/webhooks/payout | Та же подпись; идемпотентное применение |
| GET | /api/demo/reserve | X-Demo-Key: остаток, свободный резерв, пул |
| POST | /api/demo/transfers | X-Demo-Key: добавить событие сети |
| POST | /api/demo/chain-outage | X-Demo-Key, `{ "down":true }` |

## Создание заявки

```json
{
  "amount":"100",
  "sender":"TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
  "recipient":"demo-card-1234",
  "acceptTerms":true,
  "accessToken":"64 случайных hex-символа",
  "amlScenario":"approve",
  "payScenario":"success"
}
```

Токен браузер создаёт через crypto.getRandomValues; сервер хранит SHA-256. Сохранить токен и Idempotency-Key нужно до первого запроса. Повтор после потерянного ответа использует их и неизменное тело. Выбор сценариев ошибок требует X-Demo-Key. Для 100 USDT quote возвращает fee=5.000000000, gel=257.78, gelMinor=25778.

## Событие эмулятора сети

```json
{
  "orderId":"идентификатор заявки",
  "amount":"80",
  "txid":"необязательный-постоянный-id",
  "index":0,
  "confirmed":true,
  "success":true,
  "wrongSender":false,
  "wrongToken":false,
  "wrongNetwork":false,
  "late":false
}
```

Один txid/index повторяет событие; подтверждение можно повысить false → true. Сумма и отправитель неизменяемы. Для доплаты используйте новый txid. Это не API реального TRON.

## Контракт HTTP-эмулятора

Loopback-порт 4001, не публикуется Docker. Все запросы требуют X-Demo-Key:

- POST /jobs/aml: key, orderId, address, network, scenario.
- POST /jobs/payout: key, orderId, amount (тетри), recipient, scenario.
- GET /jobs/:key: прежнее задание и результат.
- GET /chain?cursor=N: страница append-only журнала до 100 событий, следующий cursor, hasMore, asOf.

POST с тем же ключом и данными возвращает прежнее задание; другие данные — 409. Потерянный ответ эмулируется 504 после сохранения задания. Поиск по ключу его найдёт.

Клиентская форма обслуживается на порту 3000. Панель на порту 3001 использует тот же API и PostgreSQL; список защищён `X-Demo-Key`. Панель предоставляет сценарии AML/выплат и формирует события входящих переводов для проверки состояний.

Фоновые AML/payout jobs атомарно сохраняются с изменением заявки в SQL-таблице `outbox`; worker арендует записи, увеличивает attempts и повторяет внешний запрос с тем же постоянным ключом. Конкретные поля/сценарии падения и ограничения описаны в `docs/LOGIC.md`.

Webhook: `{eventId,kind,orderId,report}`. Подписывается точное UTF-8 тело. Повтор безопасен благодаря неизменяемому отчёту и терминальным состояниям. Отдельный полный журнал всех HTTP-callback в v1 не реализован.

Ошибки: 400 — валидация, 401 — ключ/подпись, 403 — выбор сценария без ключа, 404 — недоступная заявка/маршрут, 409 — конфликт данных, 429 — локальный лимит запросов.
