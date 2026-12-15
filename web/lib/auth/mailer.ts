import { siteUrl, siteUrlProblem } from "@/lib/site";
import { getMessages, type Locale } from "@/lib/i18n";
import type { NotificationKind } from "@/lib/notifications/kinds";
import { consoleMailAllowed } from "./mail-policy";
import { sendSmtp, SmtpError } from "./smtp";
import { smtpConfig } from "./smtp-message";

/**
 * Mail transport:
 *  - SMTP when SMTP_HOST is set (any provider: Brevo, Mailgun, Amazon SES, Yandex 360, a mail catcher such as Mailpit
 *    in development). TLS is required except to a host on this machine; see smtp-message.ts;
 *  - MAIL_TRANSPORT=console, or development without SMTP: the message is printed to the server console
 *    (refused on a real production host, see consoleMailAllowed);
 *  - otherwise nothing is sent and an error is logged.
 * Never logs the message, the recipient or the provider's reply text: they contain account links and addresses.
 */
export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  const siteProblem = siteUrlProblem();
  if (siteProblem) {
    console.error(`mail not sent: ${siteProblem}`);
    return false;
  }
  const forceConsole = process.env.MAIL_TRANSPORT === "console";
  let smtp = null;
  if (!forceConsole) {
    try {
      smtp = smtpConfig(process.env);
    } catch (err) {
      console.error("mail is misconfigured:", err instanceof Error ? err.message : "unknown error");
      return false;
    }
  }
  if (smtp) {
    try {
      await sendSmtp(smtp, to, subject, text);
      return true;
    } catch (err) {
      console.error("mail was not sent:", err instanceof SmtpError ? err.message : "connection or TLS error");
      return false;
    }
  }
  if (consoleMailAllowed()) {
    console.info(`[mail:dev] to=${to}\nsubject=${subject}\n${text}\n`);
    return true;
  }
  console.error(
    forceConsole
      ? "MAIL_TRANSPORT=console is refused on a non-local production host: e-mail was not sent"
      : "mail provider is not configured (SMTP_HOST): e-mail was not sent",
  );
  return false;
}

const TEXT = {
  ru: {
    existsSubject: "Попытка регистрации",
    existsBody: "Кто-то пытался зарегистрироваться с этим адресом, но аккаунт уже существует. Если это были вы, просто войдите или восстановите пароль. Если нет, ничего делать не нужно.",
    verifySubject: "Подтвердите почту",
    verifyBody: (link: string) => `Чтобы подтвердить адрес почты, откройте ссылку (действует 24 часа):\n${link}\n\nЕсли вы не регистрировались, просто проигнорируйте письмо.`,
    resetSubject: "Сброс пароля",
    resetBody: (link: string) => `Чтобы задать новый пароль, откройте ссылку (действует 1 час):\n${link}\n\nЕсли вы не запрашивали сброс, проигнорируйте письмо: пароль не изменится.`,
    signupSubject: "Завершите регистрацию",
    signupBody: (link: string) => `Чтобы завершить регистрацию, откройте ссылку и задайте пароль (действует 24 часа):\n${link}\n\nЕсли вы не регистрировались, просто проигнорируйте письмо: аккаунт не будет создан.`,
    linkedSubject: "К аккаунту добавлен вход через Google",
    linkedBody: (link: string) => `К вашему аккаунту добавлен вход через Google, а все устройства, где вы входили, отключены. Если это были не вы, сразу смените пароль:\n${link}`,
  },
  en: {
    existsSubject: "Sign-up attempt",
    existsBody: "Someone tried to sign up with this address, but an account already exists. If it was you, log in or reset your password. If not, no action is needed.",
    verifySubject: "Confirm your email",
    verifyBody: (link: string) => `To confirm your email address, open this link (valid for 24 hours):\n${link}\n\nIf you did not sign up, just ignore this message.`,
    resetSubject: "Password reset",
    resetBody: (link: string) => `To set a new password, open this link (valid for 1 hour):\n${link}\n\nIf you did not request a reset, ignore this message: your password will not change.`,
    signupSubject: "Finish signing up",
    signupBody: (link: string) => `To finish signing up, open this link and set a password (valid for 24 hours):\n${link}\n\nIf you did not sign up, just ignore this message: no account will be created.`,
    linkedSubject: "Google sign-in added to your account",
    linkedBody: (link: string) => `Google sign-in was added to your account, and every device where you were signed in has been signed out. If this was not you, change your password now:\n${link}`,
  },
  uz: {
    existsSubject: "Róyxatdan ótiş urinişi",
    existsBody: "Kimdir bu manzil bilan róyxatdan ótmoqchi bo‘ldi, lekin akkaunt allaqaçon mavjud. Agar bu siz bo‘lsangiz, kiriń yoki parolni tiklań. Aks holda hech narsa qilmaslik kifoya.",
    verifySubject: "Poçtani tasdiqlań",
    verifyBody: (link: string) => `Pochta manzilini tasdiqlash uchun havolani oching (24 soat amal qiladi):\n${link}\n\nAgar ro‘yxatdan o‘tmagan bo‘lsangiz, xatni e’tiborsiz qoldiring.`,
    resetSubject: "Parolni tiklaş",
    resetBody: (link: string) => `Yangi parol o‘rnatish uchun havolani oching (1 soat amal qiladi):\n${link}\n\nAgar tiklashni so‘ramagan bo‘lsangiz, xatni e’tiborsiz qoldiring: parol o‘zgarmaydi.`,
    signupSubject: "Róyxatdan ótişni yakunlań",
    signupBody: (link: string) => `Róyxatdan ótişni yakunlaş uçun havolani oçiń va parol óylab topiń (24 soat amal qiladi):\n${link}\n\nAgar róyxatdan ótmagan bólsańiz, xatni e’tiborsiz qoldiriń: akkaunt yaratilmaydi.`,
    linkedSubject: "Akkauntińizga Google orqali kiriş qóşildi",
    linkedBody: (link: string) => `Akkauntińizga Google orqali kiriş qóşildi va siz kirgan barça qurilmalardan çiqarildińiz. Agar bu siz bólmasańiz, darhol parolni ózgartiriń:\n${link}`,
  },
  "uz-cyrl": {
    existsSubject: "Рўйхатдан ўтиш уриниши",
    existsBody: "Кимдир бу манзил билан рўйхатдан ўтмоқчи бўлди, лекин аккаунт аллақачон мавжуд. Агар бу сиз бўлсангиз, киринг ёки паролни тикланг. Акс ҳолда ҳеч нарса қилмаслик кифоя.",
    verifySubject: "Почтани тасдиқланг",
    verifyBody: (link: string) => `Почта манзилини тасдиқлаш учун ҳаволани очинг (24 соат амал қилади):\n${link}\n\nАгар рўйхатдан ўтмаган бўлсангиз, хатни эътиборсиз қолдиринг.`,
    resetSubject: "Паролни тиклаш",
    resetBody: (link: string) => `Янги парол ўрнатиш учун ҳаволани очинг (1 соат амал қилади):\n${link}\n\nАгар тиклашни сўрамаган бўлсангиз, хатни эътиборсиз қолдиринг: парол ўзгармайди.`,
    signupSubject: "Рўйхатдан ўтишни якунланг",
    signupBody: (link: string) => `Рўйхатдан ўтишни якунлаш учун ҳаволани очинг ва парол ўйлаб топинг (24 соат амал қилади):\n${link}\n\nАгар рўйхатдан ўтмаган бўлсангиз, хатни эътиборсиз қолдиринг: аккаунт яратилмайди.`,
    linkedSubject: "Аккаунтингизга Google орқали кириш қўшилди",
    linkedBody: (link: string) => `Аккаунтингизга Google орқали кириш қўшилди ва сиз кирган барча қурилмалардан чиқарилдингиз. Агар бу сиз бўлмасангиз, дарҳол паролни ўзгартиринг:\n${link}`,
  },
  kaa: {
    existsSubject: "Dizimnen ótiw urınısı",
    existsBody: "Kimdur usı mánzil menen dizimnen ótpekshi boldı, biraq akkaunt aldın bar. Eger bul siz bolsańız, kiriń yamasa paroldı tiklań. Bolmasa hesh nárse islew shárt emes.",
    verifySubject: "Pochtanı tastıyıqlań",
    verifyBody: (link: string) => `Pochta mánzilin tastıyıqlaw ushın siltewdi ashıń (24 saat isleydi):\n${link}\n\nEger dizimnen ótpegen bolsańız, xattı itibarsız qaldırıń.`,
    resetSubject: "Paroldı tiklew",
    resetBody: (link: string) => `Jańa parol ornatıw ushın siltewdi ashıń (1 saat isleydi):\n${link}\n\nEger tiklewdi sorımaǵan bolsańız, xattı itibarsız qaldırıń: parol ózgermeydi.`,
    signupSubject: "Dizimnen ótiwdi juwmaqlań",
    signupBody: (link: string) => `Dizimnen ótiwdi juwmaqlaw ushın siltewdi ashıń hám parol oylap tabıń (24 saat isleydi):\n${link}\n\nEger dizimnen ótpegen bolsańız, xattı itibarsız qaldırıń: akkaunt jaratılmaydı.`,
    linkedSubject: "Akkauntıńızǵa Google arqalı kiriw qosıldı",
    linkedBody: (link: string) => `Akkauntıńızǵa Google arqalı kiriw qosıldı hám siz kirgen barlıq qurılmalardan shıǵarıldıńız. Eger bul siz bolmasańız, dárhal paroldı ózgertiń:\n${link}`,
  },
  ky: {
    existsSubject: "Катталуу аракети",
    existsBody: "Кимдир бирөө бул дарек менен катталууга аракет кылды, бирок аккаунт мурунтан эле бар. Эгер бул сиз болсоңуз, кириңиз же сырсөздү калыбына келтириңиз. Болбосо, эч нерсе кылуунун кереги жок.",
    verifySubject: "Почтаңызды ырастаңыз",
    verifyBody: (link: string) => `Почта дарегин ырастоо үчүн шилтемени ачыңыз (24 саат жарактуу):\n${link}\n\nЭгер катталбаган болсоңуз, катты көңүлгө албаңыз.`,
    resetSubject: "Сырсөздү калыбына келтирүү",
    resetBody: (link: string) => `Жаңы сырсөз коюу үчүн шилтемени ачыңыз (1 саат жарактуу):\n${link}\n\nЭгер калыбына келтирүүнү сурабасаңыз, катты көңүлгө албаңыз: сырсөз өзгөрбөйт.`,
    signupSubject: "Катталууну аяктаңыз",
    signupBody: (link: string) => `Катталууну аяктоо үчүн шилтемени ачып, сырсөз коюңуз (24 саат жарактуу):\n${link}\n\nЭгер катталбаган болсоңуз, катты көңүлгө албаңыз: аккаунт түзүлбөйт.`,
    linkedSubject: "Аккаунтуңузга Google аркылуу кирүү кошулду",
    linkedBody: (link: string) => `Аккаунтуңузга Google аркылуу кирүү кошулду жана сиз кирген бардык түзмөктөр өчүрүлдү. Эгер бул сиз болбосоңуз, сырсөздү дароо алмаштырыңыз:\n${link}`,
  },
  kk: {
    existsSubject: "Тіркелу әрекеті",
    existsBody: "Біреу осы мекенжаймен тіркелмек болды, бірақ аккаунт бұрыннан бар. Егер бұл сіз болсаңыз, жай ғана кіріңіз немесе құпиясөзді қалпына келтіріңіз. Әйтпесе ештеңе істеудің қажеті жоқ.",
    verifySubject: "Поштаңызды растаңыз",
    verifyBody: (link: string) => `Пошта мекенжайын растау үшін сілтемені ашыңыз (24 сағат жарамды):\n${link}\n\nЕгер тіркелмеген болсаңыз, хатты елемеңіз.`,
    resetSubject: "Құпиясөзді қалпына келтіру",
    resetBody: (link: string) => `Жаңа құпиясөз орнату үшін сілтемені ашыңыз (1 сағат жарамды):\n${link}\n\nЕгер қалпына келтіруді сұрамаған болсаңыз, хатты елемеңіз: құпиясөз өзгермейді.`,
    signupSubject: "Тіркелуді аяқтаңыз",
    signupBody: (link: string) => `Тіркелуді аяқтау үшін сілтемені ашып, құпиясөз ойлап табыңыз (24 сағат жарамды):\n${link}\n\nЕгер тіркелмеген болсаңыз, хатты елемеңіз: аккаунт жасалмайды.`,
    linkedSubject: "Аккаунтыңызға Google арқылы кіру қосылды",
    linkedBody: (link: string) => `Аккаунтыңызға Google арқылы кіру қосылды және сіз кірген барлық құрылғылардан шығарылдыңыз. Егер бұл сіз болмасаңыз, құпиясөзді дереу өзгертіңіз:\n${link}`,
  },
} as const;

export function sendVerificationEmail(to: string, lang: Locale, token: string) {
  const t = TEXT[lang];
  return sendMail(to, t.verifySubject, t.verifyBody(`${siteUrl}/${lang}/verify-email#token=${encodeURIComponent(token)}`));
}

export function sendPasswordResetEmail(to: string, lang: Locale, token: string) {
  const t = TEXT[lang];
  return sendMail(to, t.resetSubject, t.resetBody(`${siteUrl}/${lang}/reset-password#token=${encodeURIComponent(token)}`));
}

/**
 * Step 1 of sign-up: the link to set a password. The account is created only when the link is used. `roles` is the
 * preselection for the next step (`encodeChoice`), nothing more.
 */
export function sendSignupEmail(to: string, lang: Locale, token: string, roles: string) {
  const t = TEXT[lang];
  // The token goes in the fragment: browsers never send it to the server, so it stays out of access logs (R-04).
  const query = new URLSearchParams({ roles }).toString();
  const fragment = new URLSearchParams({ token }).toString();
  return sendMail(to, t.signupSubject, t.signupBody(`${siteUrl}/${lang}/register/complete?${query}#${fragment}`));
}

/** Google sign-in was just attached to an account that has a password. */
export function sendGoogleLinkedEmail(to: string, lang: Locale) {
  const t = TEXT[lang];
  return sendMail(to, t.linkedSubject, t.linkedBody(`${siteUrl}/${lang}/forgot-password`));
}

/** Sent instead of a sign-up link when someone signs up with an address that already has an account. */
export function sendAccountExistsEmail(to: string, lang: Locale) {
  const t = TEXT[lang];
  return sendMail(to, t.existsSubject, `${t.existsBody}\n\n${siteUrl}/${lang}/login`);
}

/**
 * E-mail copy of a notification. Says only what happened and links to the page with the details; no names, phones,
 * comments or reasons. The footer says where to switch these letters off.
 */
export function sendNotificationEmail(to: string, lang: Locale, kind: NotificationKind, status: string | null) {
  const m = getMessages(lang);
  const e = m.notifications.email;
  const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
  const statusText =
    kind === "verification_decision"
      ? (m.onboarding.statuses[status as keyof typeof m.onboarding.statuses] ?? "")
      : kind === "document_decision"
        ? (m.verification.review.statuses[status as keyof typeof m.verification.review.statuses] ?? "")
      : kind === "organization_decision"
        ? (m.organizations.statuses[status as keyof typeof m.organizations.statuses] ?? "")
        : kind === "complaint_decision"
          ? (m.complaints.statuses[status as keyof typeof m.complaints.statuses] ?? "")
          : (m.requests.statuses[status as keyof typeof m.requests.statuses] ?? "");
  const page =
    kind === "verification_decision" || kind === "document_decision" ? "verification" : kind === "organization_decision" ? "organization" : kind === "complaint_decision" ? "complaints" : "requests";
  // Lesson and diary letters lead to the start page, which lists the lessons (no ids in e-mail).
  const link = kind === "lesson_booked" || kind === "lesson_cancelled" ? `${siteUrl}/${lang}` : kind === "diary_entry" ? `${siteUrl}/${lang}/diary` : `${siteUrl}/${lang}/${page}`;
  const t = e[kind];
  const footer = fill(e.footer, { link: `${siteUrl}/${lang}/settings` });
  return sendMail(to, fill(t.subject, { status: statusText }), `${fill(t.body, { status: statusText, link })}\n\n${footer}`);
}
