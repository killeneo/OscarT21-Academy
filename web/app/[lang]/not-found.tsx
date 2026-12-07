"use client";

import { usePathname } from "next/navigation";
import cabinet from "@/components/cabinet.module.css";

// A page that does not exist, or one the visitor may not know exists (other people's records and staff pages answer
// the same). Kept self-contained and small: the locale comes from the address, so no dictionary is loaded here.
const TEXT = {
  ru: { skip: "Перейти к содержимому", title: "Страница не найдена", text: "Такой страницы нет, или она вам недоступна. Проверьте адрес или вернитесь на главную.", home: "На главную" },
  uz: { skip: "Mazmunga ótiş", title: "Sahifa topilmadi", text: "Bunday sahifa yóq yoki u siz uçun mavjud emas. Manzilni tekşiriń yoki bosh sahifaga qayting.", home: "Bosh sahifa" },
  "uz-cyrl": { skip: "Мазмунга ўтиш", title: "Саҳифа топилмади", text: "Бундай саҳифа йўқ ёки у сиз учун мавжуд эмас. Манзилни текширинг ёки бош саҳифага қайтинг.", home: "Бош саҳифа" },
  kaa: { skip: "Mazmunǵa ótiw", title: "Bet tabılmadı", text: "Bunday bet joq yamasa ol siz ushın qoljetimsiz. Mánzildi tekseriń yamasa bas betke qaytıń.", home: "Bas bet" },
  ky: { skip: "Мазмунга өтүү", title: "Барак табылган жок", text: "Мындай барак жок же ал сиз үчүн жеткиликсиз. Даректи текшериңиз же башкы баракка кайтыңыз.", home: "Башкы барак" },
  kk: { skip: "Мазмұнға өту", title: "Бет табылмады", text: "Мұндай бет жоқ немесе ол сізге қолжетімсіз. Мекенжайды тексеріңіз немесе басты бетке оралыңыз.", home: "Басты бет" },
  en: { skip: "Skip to content", title: "Page not found", text: "There is no such page, or it is not available to you. Check the address or go back to the home page.", home: "Home page" },
} as const;

type Lang = keyof typeof TEXT;

export default function NotFound() {
  const segment = usePathname()?.split("/")[1] ?? "";
  const lang: Lang = Object.hasOwn(TEXT, segment) ? (segment as Lang) : "ru";
  const t = TEXT[lang];
  return (
    <>
      <title>{`${t.title} — AYRA`}</title>
      <meta name="robots" content="noindex" />
      <a className="skip-link" href="#main">
        {t.skip}
      </a>
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>404</p>
            <h1 className={cabinet.hello}>{t.title}</h1>
            <p className={cabinet.subtitle}>{t.text}</p>
          </div>
        </header>
        <p style={{ marginTop: 24, display: "flex", flexWrap: "wrap", gap: 12 }}>
          <a href={`/${lang}`} className={cabinet.primary}>
            {t.home}
          </a>
        </p>
      </main>
    </>
  );
}
