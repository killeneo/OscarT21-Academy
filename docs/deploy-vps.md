# Запуск на своём сервере (VPS): от покупки до работающего сайта

Архитектура и причины выбора — в `docs/adr/0010-production-hosting.md`. Всё работает в Docker на одном сервере:
PostgreSQL, приложение, Caddy (HTTPS с автоматическими сертификатами) и ночные бэкапы.

> **До приёма реальных пользователей** закройте юридические вопросы из раздела «Что остаётся за вами» в конце.
> Пока они не закрыты, используйте сервер только с тестовыми данными.

## 0. Что нужно заранее

1. **Сервер (VPS)** в дата-центре в Узбекистане (требование локализации персональных данных, ЗРУ-547 ст. 27¹; уточните
   у юриста). Минимум: 2 vCPU, 4 ГБ RAM, 40 ГБ SSD, Ubuntu 24.04 LTS, публичный IPv4. Спросите у провайдера про
   шифрование дисков и снимки (snapshots).
2. **Домен**, например `academy.example.uz`. В DNS создайте запись `A` → IP сервера (и `AAAA`, если есть IPv6), а для
   `www` — такую же запись `A` или `CNAME` на домен: `www.<домен>` перенаправляется на основной адрес.
3. **SMTP-ящик** для писем (регистрация, сброс пароля, уведомления): хост, порт 465 или 587, логин, пароль, адрес
   отправителя на вашем домене с настроенными SPF и DKIM. Без него пользователи не смогут завершить регистрацию по почте.
4. Ваш компьютер с SSH-клиентом (в Windows уже есть: `ssh` в PowerShell).

## 1. Первый вход и защита сервера

Провайдер выдаст IP и пароль root (или попросит SSH-ключ — лучше дать ключ). На своём компьютере:

```powershell
ssh-keygen -t ed25519
```
```powershell
ssh root@<IP-сервера>
```

На сервере (дальше все команды — на сервере):

```bash
apt update && apt -y upgrade
apt -y install unattended-upgrades ufw git
adduser deploy && usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/ && chown -R deploy:deploy /home/deploy/.ssh
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable
```

Проверьте, что `ssh deploy@<IP>` работает, затем запретите вход по паролю и под root:
в `/etc/ssh/sshd_config` поставьте `PasswordAuthentication no` и `PermitRootLogin no`, затем `systemctl restart ssh`.

> Docker публикует порты в обход ufw. В нашем compose наружу открыты только 80 и 443 (Caddy), база и приложение
> недоступны извне — не добавляйте им `ports:`.

## 2. Установка Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker deploy
```
Выйдите и зайдите снова под `deploy`, проверьте: `docker compose version`.

## 3. Код и настройки

```bash
sudo mkdir -p /srv/platform && sudo chown deploy:deploy /srv/platform
git clone <адрес-вашего-репозитория> /srv/platform
cd /srv/platform
cp deploy/.env.production.example .env
chmod 600 .env
openssl rand -hex 32      # скопируйте результат в POSTGRES_PASSWORD
nano .env
```

Заполните минимум: `SITE_DOMAIN` (без `https://`), `ACME_EMAIL`, `POSTGRES_PASSWORD`, блок `SMTP_*` и `MAIL_FROM`.
Остальное (Google, Telegram, перевод) можно оставить пустым — кнопки будут неактивны.

## 4. Запуск

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Что произойдёт: соберётся образ приложения (5–10 минут в первый раз), поднимется база, применятся миграции, стартует
приложение, Caddy получит сертификат Let's Encrypt (DNS уже должен указывать на сервер).

Проверка:

```bash
docker compose -f docker-compose.prod.yml ps          # app и db — healthy, migrate — exited (0)
docker compose -f docker-compose.prod.yml logs migrate # "migrations up to date"
curl -s https://<ваш-домен>/api/health                 # {"status":"ok"}
```

Откройте `https://<ваш-домен>` в браузере.

## 5. Первый администратор

1. Зарегистрируйтесь на сайте обычным способом со своей почтой (письмо должно прийти — это заодно проверка SMTP).
2. На сервере:

```bash
cd /srv/platform
docker compose -f docker-compose.prod.yml run --rm app node scripts/user-role.mjs --email you@example.uz --role admin
```

3. Войдите на сайт заново — появится админ-панель. Модераторы назначаются так же (`--role moderator`).
   Смена роли записывается в журнал аудита; через сайт назначить admin/moderator нельзя.

## 6. Обновление до новой версии

```bash
cd /srv/platform
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

Новые миграции применятся автоматически до запуска новой версии. Перед крупными обновлениями сделайте бэкап вручную
(раздел 7). Миграции только «вперёд»: откат версии = восстановление из бэкапа.

## 7. Бэкапы

Сервис `backup` каждую ночь (в `BACKUP_HOUR`, по умолчанию 03:00 по Ташкенту) кладёт в `/srv/platform/backups`:
`db-ДАТА.dump` (база) и `documents-ДАТА.tar.gz` (документы специалистов и вложения чата). Копии старше 14 дней
удаляются.

```bash
ls -lh /srv/platform/backups
docker compose -f docker-compose.prod.yml run --rm -e BACKUP_NOW=1 backup   # бэкап прямо сейчас
docker compose -f docker-compose.prod.yml logs backup                        # "backup ... done"
```

**Обязательно:** бэкап на том же сервере не спасёт при потере сервера. Настройте копирование папки `backups` во второе
место (другой сервер/хранилище, тоже соответствующее требованиям закона), например `rsync` по cron. Файлы содержат
персональные данные — копируйте только по защищённому каналу и храните зашифрованными.

### Восстановление (проверьте один раз сразу после запуска)

```bash
cd /srv/platform
docker compose -f docker-compose.prod.yml stop app caddy
# база: удалит текущие данные и загрузит копию
docker compose -f docker-compose.prod.yml exec -T db dropdb -U app platform
docker compose -f docker-compose.prod.yml exec -T db createdb -U app platform
docker compose -f docker-compose.prod.yml exec -T db pg_restore -U app -d platform --no-owner < backups/db-ДАТА.dump
# документы
docker compose -f docker-compose.prod.yml run --rm --user root --no-deps -v "$PWD/backups:/backups:ro" \
  --entrypoint sh app -c 'rm -rf /data/documents/* && tar -xzf /backups/documents-ДАТА.tar.gz -C /data/documents && chown -R node:node /data/documents'
docker compose -f docker-compose.prod.yml up -d
```

## 8. Повседневное

- Логи: `docker compose -f docker-compose.prod.yml logs -f app` (без токенов и cookie).
- Перезапуск: `docker compose -f docker-compose.prod.yml restart app`.
- Мониторинг доступности: подключите любой внешний сервис проверки к `https://<домен>/api/health` (ответ 200 / 503).
- Место на диске: `df -h` и `docker system df`; старые образы — `docker image prune`.

## Что остаётся за вами

- **Юридическое:** подтвердить у юриста требования ЗРУ-547 (хранение в Узбекистане), зарегистрировать базу персональных
  данных в госреестре, правовое основание и согласие родителей/опекунов, сроки хранения и порядок удаления, порядок
  действий при утечке.
- **Хостинг и домен:** купить VPS в Узбекистане, домен, настроить DNS.
- **Почта:** выбрать SMTP-провайдера (предпочтительно с хранением данных в Узбекистане; зарубежный — после юридической
  оценки передачи адресов за границу), настроить SPF/DKIM/DMARC.
- **Перевод сообщений** (Yandex Cloud): включать только после юридической оценки передачи текста за границу.
- **Внешняя копия бэкапов** и проверка восстановления.
- **Безопасность до запуска:** закрыть R-03 из `docs/security/2026-11-19-reaudit.md` (виджет Telegram) и провести
  проверку инфраструктуры на тестовом сервере.
