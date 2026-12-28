import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  FormEvent,
} from "react";
import { createRoot } from "react-dom/client";
import "./ui.css";
type Row = Record<string, any>;
const money = (n: number) =>
  new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(
    Number(n),
  ) + " ден.";
const date = (d: string) => {
  if (!d) return "—";
  const t = new Date(d),
    p = (n: number) => String(n).padStart(2, "0");
  return (
    p(t.getDate()) +
    "." +
    p(t.getMonth() + 1) +
    "." +
    t.getFullYear() +
    " " +
    p(t.getHours()) +
    ":" +
    p(t.getMinutes())
  );
};
const STATUS: Row = {
  REQUESTED: "Побарано",
  ISSUED: "Издаден токен",
  USED: "Употребено",
  ADMIN: "Управител",
  CUSTOMER: "Купувач",
  PREPARING: "Во подготовка",
  CONFIRMED: "Потврдена",
  SHIPPED: "Предадена на курир",
  IN_TRANSIT: "Во транспорт",
  OUT_FOR_DELIVERY: "Во достава",
  DELIVERY_FAILED: "Неуспешен обид",
  DELIVERED: "Испорачана",
  RETURNING: "Во враќање",
  RETURNED: "Примено враќање",
  CANCELED: "Откажана",
  DUE: "Ненаплатено",
  REPORTED: "Пријавен откуп",
  REPORT: "Пријавен откуп",
  RECEIVE: "Примен прилив",
  REFUND: "Извршен поврат",
  CHECKED: "Проверен",
  INVALID: "Со грешки",
  APPLIED: "Применет",
  PARTIAL: "Делумно усогласено",
  RECONCILED: "Усогласено",
  REFUND_DUE: "За поврат",
};
const NEXT: Row = {
  PREPARING: ["SHIPPED"],
  SHIPPED: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERY_FAILED", "RETURNING"],
  IN_TRANSIT: ["OUT_FOR_DELIVERY", "DELIVERY_FAILED", "DELIVERED", "RETURNING"],
  OUT_FOR_DELIVERY: ["DELIVERED", "DELIVERY_FAILED", "RETURNING"],
  DELIVERY_FAILED: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "RETURNING"],
  DELIVERED: ["RETURNING"],
  RETURNING: [],
  RETURNED: [],
  CANCELED: [],
};
let csrf = "";
async function api(path: string, method = "GET", body?: any, token?: string) {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const d = await r.json();
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith("auth/"))
      window.dispatchEvent(new Event("dd-session-expired"));
    throw new Error(d.error || d.message || "Неуспешна промена.");
  }
  return d;
}
const Context = createContext<any>(null);
const useShop = () => useContext(Context);
const go = (path: string) => {
  location.hash = path;
};
function Head({
  title,
  kicker = "ДОМДЕКОР",
  copy = "",
}: {
  title: string;
  kicker?: string;
  copy?: string;
}) {
  return (
    <div className="page-head">
      <div>
        <div className="kicker">{kicker}</div>
        <h1>{title}</h1>
      </div>
      <p>{copy}</p>
    </div>
  );
}
function Steps({ active }: { active: number }) {
  return (
    <ol className="steps">
      {["Кошничка", "Препорака", "Плаќање", "Достава"].map((s, i) => (
        <li
          key={s}
          className={i === active ? "current" : ""}
          aria-current={i === active ? "step" : undefined}
        >
          0{i + 1} / {s}
        </li>
      ))}
    </ol>
  );
}
function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null;
}
function Form({
  action,
  children,
  label = "Зачувај",
  className = "form-grid",
  buttonClassName = "button dark wide",
  after,
}: {
  action: (d: any) => Promise<any>;
  children: React.ReactNode;
  label?: string;
  className?: string;
  buttonClassName?: string;
  after?: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className={className}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setError("");
        setBusy(true);
        try {
          await action(Object.fromEntries(new FormData(e.currentTarget)));
          after?.();
        } catch (e: any) {
          setError(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="wide">
        <ErrorBox error={error} />
      </div>
      {children}
      <button disabled={busy} className={buttonClassName} type="submit">
        {busy ? "Се зачувува…" : label}
      </button>
    </form>
  );
}
function Field({
  name,
  label,
  value = "",
  type = "text",
  required = true,
  wide = false,
  min,
  step,
}: {
  name: string;
  label: string;
  value?: any;
  type?: string;
  required?: boolean;
  wide?: boolean;
  min?: number;
  step?: string;
}) {
  return (
    <label className={wide ? "wide" : ""}>
      {label}
      <input
        name={name}
        type={type}
        defaultValue={value ?? ""}
        required={required}
        min={min}
        step={step}
        maxLength={type === "number" ? undefined : 200}
      />
    </label>
  );
}
function ProfileFields({ value = {}, cities }: { value?: Row; cities: Row }) {
  const [city, setCity] = useState(value.city || "Скопје"),
    [postal, setPostal] = useState(value.postal || "1000");
  return (
    <>
      <Field name="name" label="Име и презиме" value={value.name} wide />
      <Field name="phone" label="Телефон" value={value.phone} type="tel" />
      <label>
        Град / општина
        <select
          name="city"
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setPostal(cities[e.target.value]?.[0] || "");
          }}
        >
          {Object.keys(cities).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <Field name="street" label="Улица и број" value={value.street} wide />
      <label>
        Поштенски број
        <input
          name="postal"
          required
          pattern="[0-9]{4}"
          value={postal}
          onChange={(e) => setPostal(e.target.value)}
          inputMode="numeric"
        />
      </label>
      <label>
        Држава
        <input value="Северна Македонија" readOnly />
      </label>
      {city === "Друго место во Северна Македонија" && (
        <Field
          name="locality"
          label="Место за достава"
          value={value.locality}
          wide
        />
      )}
    </>
  );
}
function ProductCard({ p, base }: { p: Row; base?: number }) {
  const { add, notify } = useShop();
  return (
    <article className="product-card">
      <a className="product-image" href={"#product/" + p.id}>
        <img src={p.image_url} alt={"Илустрација: " + p.name} />
        <span className="badge">
          {p.image_url.startsWith("/api/media/")
            ? "ФОТОГРАФИЈА"
            : "ДЕМО ИЛУСТРАЦИЈА"}
        </span>
      </a>
      <div className="product-title">
        <h3>
          <a href={"#product/" + p.id}>{p.name}</a>
        </h3>
        <strong className="price">{money(p.price)}</strong>
      </div>
      <p>
        {p.color} · {p.size} · {p.sku}
      </p>
      <div className="product-meta">
        <span>{p.category}</span>
        <span>{p.available ? "На залиха: " + p.available : "Нема залиха"}</span>
      </div>
      <button
        className="button dark"
        disabled={!p.available}
        data-add={p.id}
        onClick={() =>
          (async () => {
            await add(p.id, base);
            if (base)
              await api("recommendations/events", "POST", {
                kind: "ACCEPTED",
                base_id: base,
                related_id: p.id,
              });
          })().catch((e: any) => notify(e.message))
        }
      >
        Додај во кошничка +
      </button>
    </article>
  );
}
function Catalog() {
  const { products } = useShop();
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState("Сите");
  const filtered = products.filter(
    (p: Row) =>
      (category === "Сите" || p.category === category) &&
      (p.name + " " + p.sku).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <section className="hero-small">
        <div>
          <div className="kicker">ВНИМАТЕЛНО ИЗБРАНИ ДЕТАЛИ</div>
          <h1>
            Мали детали.
            <br />
            <em>Топол дом.</em>
          </h1>
          <p>
            Вазни, свеќници и украси што се надополнуваат.
            <br />
            Домашна достава. Плаќање при прием.
          </p>
          <a className="button dark" href="#cart">
            Вашиот избор →
          </a>
        </div>
        <img src="/static/vase.svg" alt="Илустрација на вазна" />
      </section>
      <h2>Пронајдете ја вашата комбинација.</h2>
      <div className="tools">
        <input
          aria-label="Пребарај производи"
          placeholder="Пребарај производ или шифра…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Категорија"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {["Сите", ...new Set(products.map((p: Row) => p.category))].map(
            (c: any) => (
              <option key={c}>{c}</option>
            ),
          )}
        </select>
      </div>
      <div className="product-grid">
        {filtered.map((p: Row) => (
          <ProductCard key={p.id} p={p} />
        ))}
        {!filtered.length && <p>Нема резултати.</p>}
      </div>
    </>
  );
}
function Product({ id }: { id: number }) {
  const { products, notify } = useShop(),
    p = products.find((p: Row) => p.id === id);
  const [recs, setRecs] = useState<Row[]>([]);
  useEffect(() => {
    api("recommendations?base=" + id)
      .then(setRecs)
      .catch((e: any) => notify(e.message));
  }, [id]);
  if (!p) return <p>Производот не е достапен.</p>;
  return (
    <>
      <Head title={p.name} copy={p.description} />
      <div className="recommend panel">
        <img src={p.image_url} alt={p.name} />
        <div>
          <ProductCard p={p} />
          <p>
            Расположлива залиха: {p.available}. Резервацијата се врши при
            потврда.
          </p>
        </div>
      </div>
      <h2>Усогласете го вашиот избор</h2>
      <p>Достапни комплементарни украси според рачно поставени правила.</p>
      <div className="product-grid">
        {recs.map((r) => (
          <ProductCard key={r.id} p={r} base={id} />
        ))}
        {!recs.length && <p>Моментално нема достапни предлози.</p>}
      </div>
    </>
  );
}
function Summary({
  fee,
  children,
}: {
  fee: number;
  children?: React.ReactNode;
}) {
  const { cart } = useShop();
  const subtotal = cart.reduce((n: number, i: Row) => n + i.qty * i.price, 0);
  return (
    <aside className="panel summary">
      <h2>Вашата нарачка</h2>
      {cart.map((i: Row) => (
        <div className="row" key={i.id}>
          <span>
            {i.name} × {i.qty}
          </span>
          <span>{money(i.price * i.qty)}</span>
        </div>
      ))}
      <div className="row">
        <span>Производи</span>
        <strong>{money(subtotal)}</strong>
      </div>
      <div className="row">
        <span>Достава</span>
        <strong>{money(fee)}</strong>
      </div>
      <div className="row total">
        <strong>Вкупно</strong>
        <strong data-testid="total">{money(subtotal + fee)}</strong>
      </div>
      {children}
      <p className="hint">
        Цените се конечни демо износи во MKD. Плаќање при достава, без
        дополнителна такса за откуп.
      </p>
    </aside>
  );
}
function CartOffers() {
  const { cart, add, notify } = useShop();
  const [offers, setOffers] = useState<Row[]>([]);
  const signature = cart.map((i: Row) => i.id + ":" + i.qty).join(",");
  useEffect(() => {
    let live = true;
    api("recommendations")
      .then((data) => {
        if (!live) return;
        setOffers(data);
        for (const p of data)
          api("recommendations/events", "POST", {
            kind: "SHOWN",
            base_id: p.base_id,
            related_id: p.id,
          }).catch(() => {});
      })
      .catch((e: any) => notify(e.message));
    return () => {
      live = false;
    };
  }, [signature]);
  if (!offers.length) return null;
  return (
    <section
      className="cart-offers"
      aria-label="Комплементарни предлози во кошничката"
    >
      <h2>Усогласете го вашиот избор</h2>
      <p>
        Достапни комплементарни украси. Додајте само ако сакате; може да
        продолжите и без додаток.
      </p>
      <div className="cart-offer-list">
        {offers.map((p) => (
          <article className="cart-offer-compact" key={p.id}>
            <img src={p.image_url} alt={p.name} />
            <div>
              <h3>{p.name}</h3>
              <p className="hint">
                На залиха: {p.available} · {p.sku}
              </p>
              <strong>{money(p.price)}</strong>
            </div>
            <button
              className="button dark"
              data-add={p.id}
              onClick={() => {
                (async () => {
                  await add(p.id, p.base_id);
                  await api("recommendations/events", "POST", {
                    kind: "ACCEPTED",
                    base_id: p.base_id,
                    related_id: p.id,
                  }).catch(() => {});
                })().catch((e: any) => notify(e.message));
              }}
            >
              Додај во кошничка +
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
function Cart() {
  const { cart, setCart, delivery, notify } = useShop();
  async function change(id: number, delta: number) {
    const next = cart
      .map((i: Row) => ({
        id: i.id,
        qty: i.qty + (i.id === id ? delta : 0),
        recommendation_base: i.recommendation_base,
      }))
      .filter((i: Row) => i.qty > 0);
    await setCart(next);
  }
  return (
    <>
      <Steps active={0} />
      <Head
        title="Кошничка"
        kicker="ВАШИОТ ИЗБОР"
        copy="Проверете ги ставките. Залихата се резервира при потврда на нарачката."
      />
      {!cart.length ? (
        <div className="panel empty">
          <h2>Кошничката е празна.</h2>
          <a href="#catalog" className="button dark">
            Разгледај ја колекцијата
          </a>
        </div>
      ) : (
        <div className="layout">
          <section className="panel">
            {cart.map((i: Row) => (
              <article className="cart-item" key={i.id}>
                <img src={i.image_url} alt={i.name} />
                <div>
                  <h3>{i.name}</h3>
                  <span className="available">
                    Достапно: {i.available} · {i.sku}
                  </span>
                  <div className="qty">
                    <button
                      aria-label={"Намали " + i.name}
                      onClick={() =>
                        change(i.id, -1).catch((e: any) => notify(e.message))
                      }
                    >
                      −
                    </button>
                    <span>{i.qty}</span>
                    <button
                      aria-label={"Зголеми " + i.name}
                      onClick={() =>
                        change(i.id, 1).catch((e: any) => notify(e.message))
                      }
                    >
                      +
                    </button>
                    <button
                      className="remove"
                      onClick={() =>
                        change(i.id, -i.qty).catch((e: any) =>
                          notify(e.message),
                        )
                      }
                    >
                      Отстрани
                    </button>
                  </div>
                </div>
                <strong>{money(i.qty * i.price)}</strong>
              </article>
            ))}
            <p className="hint">
              Нема автоматски додадени артикли. Скопје: {money(delivery.skopje)}
              ; други места: {money(delivery.other)}.
            </p>
            <a className="text-link" href="#catalog">
              ← Продолжи со разгледување
            </a>
          </section>
          <Summary fee={delivery.skopje}>
            <a className="button dark" href="#recommendation">
              Погледни препорака →
            </a>
          </Summary>
        </div>
      )}
      {cart.length > 0 && <CartOffers />}
    </>
  );
}
function Recommendation() {
  const { cart, delivery, add, notify } = useShop();
  const [recs, setRecs] = useState<Row[] | null>(null);
  useEffect(() => {
    api("recommendations")
      .then((r) => {
        setRecs(r);
        if (r[0])
          api("recommendations/events", "POST", {
            kind: "SHOWN",
            base_id: r[0].base_id,
            related_id: r[0].id,
          }).catch(() => {});
      })
      .catch((e: any) => notify(e.message));
  }, []);
  async function choose(accept: boolean) {
    const p = recs?.[0];
    if (!p) return;
    if (accept) await add(p.id, p.base_id);
    await api("recommendations/events", "POST", {
      kind: accept ? "ACCEPTED" : "SKIPPED",
      base_id: p.base_id,
      related_id: p.id,
    });
    go("payment");
  }
  if (!cart.length) return <Cart />;
  const p = recs?.[0];
  return (
    <>
      <Steps active={1} />
      <Head
        title="Уште малку хармонија."
        kicker="ДЕТАЛИ ШТО СЕ НАДОПОЛНУВААТ"
        copy="Рачно поставена комплементарна врска и проверена залиха. Изборот е ваш."
      />
      <div className="layout">
        <section className="panel">
          {recs === null ? (
            <p>Се проверува достапноста…</p>
          ) : p ? (
            <div className="recommend">
              <img src={p.image_url} alt={p.name} />
              <div>
                <span className="status-pill">На залиха: {p.available}</span>
                <h2>{p.name}</h2>
                <p>
                  Комплементарен украс за избраниот производ. Илустративен демо
                  предлог.
                </p>
                <strong className="price">{money(p.price)}</strong>
                <div className="actions">
                  <button
                    id="accept"
                    className="button dark"
                    onClick={() =>
                      choose(true).catch((e: any) => notify(e.message))
                    }
                  >
                    Додај и продолжи →
                  </button>
                  <button
                    id="skip"
                    className="outline"
                    onClick={() =>
                      choose(false).catch((e: any) => notify(e.message))
                    }
                  >
                    Продолжи без додаток
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <h2>Нема достапни предлози.</h2>
              <a className="button dark" href="#payment">
                Продолжи кон плаќање →
              </a>
            </>
          )}
          <div className="note-box">
            Ништо не се додава автоматски. Залихата и цените повторно се
            проверуваат при потврда.
          </div>
        </section>
        <Summary fee={delivery.skopje} />
      </div>
    </>
  );
}
function trackingCode() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  while (code.length < 6) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0];
    if (byte < 252) code += alphabet[byte % 36];
  }
  return code;
}
function draft() {
  let value = sessionStorage.getItem("dd.draft");
  if (value && JSON.parse(value).token?.length !== 6) value = null;
  if (!value) {
    value = JSON.stringify({
      requestKey: crypto.randomUUID(),
      token: trackingCode(),
    });
    sessionStorage.setItem("dd.draft", value);
  }
  return JSON.parse(value);
}
function Payment() {
  const { cart, cities, delivery, account, refresh } = useShop(),
    [profile, setProfile] = useState<Row | null>(null),
    [city, setCity] = useState("Скопје"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (account?.role === "CUSTOMER")
      api("profile").then((p) => {
        setProfile(p || {});
        setCity(p?.city || "Скопје");
      });
    else {
      const saved = JSON.parse(
        sessionStorage.getItem("dd.checkout.contact") || "{}",
      );
      setProfile(saved);
      setCity(saved.city || "Скопје");
    }
  }, []);
  if (!cart.length) return <Cart />;
  if (!profile) return <p>Се вчитува…</p>;
  const fee = city === "Скопје" ? delivery.skopje : delivery.other;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const customer = Object.fromEntries(new FormData(e.currentTarget));
    sessionStorage.setItem("dd.checkout.contact", JSON.stringify(customer));
    const payload = {
      ...draft(),
      customer,
      country: "MK",
      payment: "COD",
      expectedTotal:
        cart.reduce((n: number, i: Row) => n + i.price * i.qty, 0) + fee,
    };
    try {
      const order = await api("orders", "POST", payload);
      sessionStorage.setItem("dd.order." + order.id, order.token);
      sessionStorage.removeItem("dd.draft");
      sessionStorage.removeItem("dd.checkout.contact");
      await refresh();
      go("confirmation/" + order.id);
    } catch (e: any) {
      if (e.message.includes("Кодот е веќе зафатен"))
        sessionStorage.removeItem("dd.draft");
      setError(e.message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Steps active={2} />
      <Head
        title="Плаќање и адреса"
        kicker={account ? "ВАШИОТ ПРОФИЛ" : "КУПУВАЊЕ КАКО ГОСТИН"}
        copy="Внесувајте измислени податоци. Достава само во Северна Македонија."
      />
      <form
        id="checkout"
        onSubmit={submit}
        onChange={(e) => {
          const target = e.target as unknown as HTMLInputElement;
          if (target.name === "city") setCity(target.value);
        }}
      >
        <div className="layout">
          <section className="panel">
            <ErrorBox error={error} />
            <div className="form-grid">
              <h2>Каде да доставиме?</h2>
              <ProfileFields value={profile} cities={cities} />
              <Field
                name="email"
                label="Е-пошта (незадолжително)"
                type="email"
                required={false}
                value={profile.email}
                wide
              />
            </div>
            <label className="payment-choice">
              <input name="payment" type="radio" value="COD" defaultChecked />{" "}
              <strong>Плаќање при достава</strong>
              <p className="hint">
                Во готово при прием. Потврдата создава обврска, а не примена
                уплата.
              </p>
            </label>
            <label>
              <input name="consent" type="checkbox" required /> Ги проверив
              адресата, ставките и вкупниот износ.
            </label>
            <p className="hint">
              Проценет рок: 2–{delivery.days} календарски дена. Демо тарифа.
            </p>
            <a href="#cart" className="text-link">
              ← Измени кошничка
            </a>
          </section>
          <Summary fee={fee}>
            <button
              id="confirm"
              disabled={busy}
              className="button dark"
              type="submit"
            >
              {busy ? "Се потврдува…" : "Потврди демо нарачка →"}
            </button>
          </Summary>
        </div>
      </form>
    </>
  );
}
function Order({
  id,
  confirmation = false,
}: {
  id: number;
  confirmation?: boolean;
}) {
  const { account, notify, refresh } = useShop(),
    [order, setOrder] = useState<Row | null>(null),
    [error, setError] = useState("");
  const token = sessionStorage.getItem("dd.order." + id) || undefined;
  const load = () =>
    api("orders/" + id, "GET", undefined, token)
      .then(setOrder)
      .catch((e: any) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);
  const act = async (path: string, d: any = {}) => {
    await api("orders/" + id + "/" + path, "POST", d, token);
    await load();
    await refresh();
  };
  if (error) return <ErrorBox error={error} />;
  if (!order) return <p>Се вчитува нарачката…</p>;
  const o = order,
    admin = account?.role === "ADMIN";
  return (
    <>
      <Steps active={3} />
      <Head
        title={confirmation ? "Нарачката е потврдена." : "Достава · ДД-" + o.id}
        kicker={
          confirmation
            ? "БЛАГОДАРИМЕ ЗА ВАШИОТ ИЗБОР"
            : "ОД НАШИОТ МАГАЦИН ДО ВАШИОТ ДОМ"
        }
        copy="Функционална демо евиденција. Нема вистинска наплата, курир или испратени известувања."
      />
      <div className="layout">
        <section className="panel">
          {confirmation && <div className="confirmation-mark">✓</div>}
          <span className="status-pill">
            Нарачка ДД-{o.id} · {STATUS[o.shipment_status]}
          </span>
          <h2>{STATUS[o.shipment_status]}</h2>
          <p>
            Проценето пристигнување: <strong>{o.eta || "Не е внесено"}</strong>{" "}
            · {o.closed ? "Следењето е затворено." : "Следењето е отворено."}
          </p>
          <p>
            Број на пратка:{" "}
            <strong>{o.tracking_no || "Сè уште не е доделен"}</strong>
          </p>
          {confirmation && token && (
            <div className="note-box">
              Зачувајте го тајниот код за следење:
              <code className="token">{token}</code>Чувајте го приватно; не се
              испраќа по е-пошта.
            </div>
          )}
          <ul className="timeline">
            {o.events.map((e: Row, i: number) => (
              <li className="active" key={i}>
                <strong>{STATUS[e.status]}</strong>
                <p>
                  {e.event_time_known === false
                    ? "Запис од увоз (точниот датум на настанот не е познат): " +
                      date(e.at)
                    : date(e.at)}
                  <br />
                  {e.note}
                </p>
              </li>
            ))}
          </ul>
          {!o.closed &&
            [
              "SHIPPED",
              "IN_TRANSIT",
              "OUT_FOR_DELIVERY",
              "DELIVERY_FAILED",
              "DELIVERED",
            ].includes(o.shipment_status) && (
              <Form label="Побарај враќање" action={(d) => act("return", d)}>
                <Field name="note" label="Причина за враќање" wide />
              </Form>
            )}
          <div className="order-navigation">
            {confirmation ? (
              <a className="button dark" href={"#order/" + o.id}>
                Следи ја доставата →
              </a>
            ) : (
              <a className="button outline" href={"#confirmation/" + o.id}>
                Преглед на потврдата
              </a>
            )}
          </div>
          {o.shipment_status === "PREPARING" && !o.closed && (
            <section
              className="cancel-order-panel"
              aria-label="Откажување на нарачката"
            >
              <h3>Откажување на нарачката</h3>
              <p className="hint">
                Достапно додека пратката не е предадена на курир. Со откажување
                се ослободуваат резервираните артикли.
              </p>
              <Form
                className="cancel-order-form"
                buttonClassName="button cancel-order-button"
                label="Откажи пред предавање"
                action={() => act("cancel")}
              >
                <label className="cancel-confirmation">
                  <input type="checkbox" required />
                  <span>Потврдувам дека сакам да ја откажам нарачката.</span>
                </label>
              </Form>
            </section>
          )}
        </section>
        <aside className="panel summary">
          <h2>Детали за нарачката</h2>
          <p>
            <strong>{o.contact_snapshot.name}</strong>
            <br />
            {o.address_snapshot.street}
            <br />
            {o.address_snapshot.postal}{" "}
            {o.address_snapshot.locality || o.address_snapshot.city}
            <br />
            Северна Македонија
            <br />
            {o.contact_snapshot.phone}
          </p>
          {o.items.map((i: Row) => (
            <div className="row" key={i.id}>
              <span>
                {i.name} × {i.qty}
                {i.returned_qty > 0 && (
                  <small> · вратени {i.returned_qty}</small>
                )}
              </span>
              <span>{money(i.unit_price * i.qty)}</span>
            </div>
          ))}
          <div className="row">
            <span>Достава</span>
            <span>{money(o.delivery_fee)}</span>
          </div>
          <div className="row total">
            <strong>Вкупно</strong>
            <strong>{money(o.total)}</strong>
          </div>
          <p>
            <strong>Наплата: {STATUS[o.payment_status]}</strong>
          </p>
          {[
            ["Обврска", o.due],
            ["Пријавен откуп", o.reported],
            ["Примени средства", o.received],
            ["Вратени средства", o.refunded],
          ].map(([name, value]) => (
            <div className="row" key={name}>
              <span>{name}</span>
              <span>{money(Number(value))}</span>
            </div>
          ))}
          <p className="hint">
            Статусот на доставата е независен од наплатата. Пријавен откуп не е
            примен прилив.
          </p>
        </aside>
      </div>
      {admin && <AdminOrder o={o} load={load} />}
    </>
  );
}
function Track() {
  return (
    <>
      <Head
        title="Следење на нарачка"
        copy="Внесете го тајниот код од потврдата. Број на нарачка не е потребен. Најавен купувач ги гледа своите нарачки и преку профилот."
      />
      <section className="panel narrow">
        <Form
          label="Провери статус"
          action={async (d) => {
            const code = d.code.trim();
            const order = await api("tracking", "POST", { code });
            sessionStorage.setItem(
              "dd.order." + order.id,
              code.length === 6 ? code.toUpperCase() : code,
            );
            go("order/" + order.id);
          }}
        >
          <Field name="code" label="Таен код за следење" wide />
        </Form>
      </section>
    </>
  );
}
function Login({ register = false }: { register?: boolean }) {
  const { setAccount, cities, refresh } = useShop();
  return (
    <>
      <Head
        title={register ? "Создајте профил" : "Добредојдовте повторно"}
        copy="Само демо сметки и измислени податоци. Гостинското купување останува достапно."
      />
      <section className="panel narrow">
        <Form
          label={register ? "Регистрирај се" : "Најави се"}
          action={async (d) => {
            const a = await api(
              "auth/" + (register ? "register" : "login"),
              "POST",
              d,
            );
            csrf = a.csrf;
            setAccount(a);
            await refresh();
            go(a.role === "ADMIN" ? "admin/orders" : "profile");
          }}
        >
          <Field name="email" label="Е-пошта" type="email" wide />
          <Field
            name="password"
            label="Лозинка (12+ знаци при регистрација)"
            type="password"
            wide
          />
          {register && <ProfileFields cities={cities} />}
        </Form>
        <p>
          {!register && (
            <>
              <a className="text-link" href="#recover">
                Ја заборавивте лозинката?
              </a>
              <br />
              <br />
            </>
          )}
          <a className="text-link" href={register ? "#login" : "#register"}>
            {register
              ? "Веќе имате профил? Најавете се."
              : "Немате профил? Регистрирајте се."}
          </a>
        </p>
      </section>
    </>
  );
}
function OrdersTable({ data }: { data: Row[] }) {
  return (
    <Table
      data={data}
      columns={{
        id: "Број",
        created_at: "Датум",
        total: "Вкупно MKD",
        shipment_status: "Достава",
        payment_status: "Наплата",
      }}
      action={(r) => (
        <a className="text-link" href={"#order/" + r.id}>
          Отвори ДД-{r.id}
        </a>
      )}
    />
  );
}
function Recovery() {
  const { notify, setAccount } = useShop();
  return (
    <>
      <Head
        title="Обновување лозинка"
        copy="Управителот го проверува идентитетот и ви дава еднократен токен. Нема автоматско испраќање е-пошта."
      />
      <div className="admin-grid">
        <section className="panel">
          <h2>Побарај обновување</h2>
          <Form
            label="Испрати барање"
            action={async (d) => {
              const r = await api("auth/recovery", "POST", d);
              notify(r.message);
            }}
          >
            <Field name="email" label="Е-пошта на сметката" type="email" wide />
          </Form>
        </section>
        <section className="panel">
          <h2>Постави нова лозинка</h2>
          <p className="hint">
            Токенот важи 30 минути и се користи само еднаш.
          </p>
          <Form
            label="Постави нова лозинка"
            action={async (d) => {
              await api("auth/reset-password", "POST", d);
              await api("auth/logout", "POST", {});
              csrf = "";
              setAccount(null);
              notify("Лозинката е променета. Најавете се повторно.");
              go("login");
            }}
          >
            <Field name="token" label="Еднократен токен" wide />
            <Field
              name="newPassword"
              label="Нова лозинка (12+ знаци)"
              type="password"
              wide
            />
          </Form>
        </section>
      </div>
    </>
  );
}
function PasswordChange() {
  const { account, setAccount, notify } = useShop();
  if (!account) return <Login />;
  return (
    <section className="panel narrow">
      <Head title="Промена на лозинка" />
      <Form
        label="Промени лозинка"
        action={async (d) => {
          await api("auth/change-password", "POST", d);
          await api("auth/logout", "POST", {});
          csrf = "";
          setAccount(null);
          notify("Лозинката е променета; сесиите се прекинати.");
          go("login");
        }}
      >
        <Field
          name="currentPassword"
          label="Тековна лозинка"
          type="password"
          wide
        />
        <Field
          name="newPassword"
          label="Нова лозинка (12+ знаци)"
          type="password"
          wide
        />
      </Form>
    </section>
  );
}
function RecoveryAdmin() {
  const [requests, setRequests] = useState<Row[]>([]),
    [issued, setIssued] = useState("");
  const load = () => api("admin/recovery").then(setRequests);
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="panel">
      <p>
        По надворешна проверка на идентитетот, издајте токен и предадете го
        директно на сопственикот. Токенот се прикажува само сега; во базата се
        чува хеш.
      </p>
      {issued && (
        <div className="note-box" role="status">
          Еднократен токен (30 минути): <code className="token">{issued}</code>
        </div>
      )}
      <Table
        data={requests}
        columns={{
          id: "Барање",
          email: "Е-пошта",
          status: "Состојба",
          created_at: "Датум",
        }}
        action={(r) =>
          r.status !== "USED" ? (
            <Form
              className="compact-form"
              label="Издај токен"
              action={async (d) => {
                const result = await api("admin/recovery/" + r.id, "POST", {
                  verified: d.verified === "on",
                  proof: d.proof,
                });
                setIssued(result.token);
                await load();
              }}
            >
              <Field name="proof" label="Референца на проверка" />
              <label className="check">
                <input name="verified" type="checkbox" required /> Идентитетот е
                проверен
              </label>
            </Form>
          ) : (
            <span>Завршено</span>
          )
        }
      />
      <p>
        <a href="#password" className="text-link">
          Промени ја сопствената лозинка
        </a>
      </p>
    </section>
  );
}
function ProductImageInput({ value }: { value?: string }) {
  const [image, setImage] = useState(value || "/static/vase.svg"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <div className="wide product-photo-field">
      <input name="image_url" type="hidden" value={image} />
      <label>
        Фотографија или илустрација
        <select value={image} onChange={(e) => setImage(e.target.value)}>
          {image.startsWith("/api/media/") && (
            <option value={image}>Зачувана фотографија</option>
          )}
          {["vase", "lamp", "planter", "organizer", "pillow"].map((x) => (
            <option key={x} value={"/static/" + x + ".svg"}>
              {
                (
                  {
                    vase: "Вазна",
                    lamp: "Свеќник",
                    planter: "Саксија",
                    organizer: "Послужавник",
                    pillow: "Перница",
                  } as Row
                )[x]
              }
            </option>
          ))}
        </select>
      </label>
      <label>
        Прикачи сопствена фотографија
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Прикачи сопствена фотографија"
          disabled={busy}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            setError("");
            try {
              if (f.size > 5 * 1024 * 1024) throw Error("Најмногу 5 MB.");
              const data = await new Promise<string>((resolve, reject) => {
                const r = new FileReader();
                r.onload = () => resolve(String(r.result));
                r.onerror = reject;
                r.readAsDataURL(f);
              });
              setImage((await api("admin/media", "POST", { data })).image_url);
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      <p className="hint">
        JPG, PNG или WebP до 5 MB. Се отстрануваат метаподатоците; фотографијата
        се зачувува со производот.
      </p>
      {busy && <p role="status">Се зачувува фотографијата…</p>}
      <ErrorBox error={error} />
      <img
        className="photo-preview"
        src={image}
        alt="Преглед на фотографијата на производот"
      />
    </div>
  );
}
function Profile() {
  const { account, cities, notify } = useShop(),
    [profile, setProfile] = useState<Row | null>(null),
    [orders, setOrders] = useState<Row[]>([]);
  useEffect(() => {
    api("profile").then((p) => setProfile(p || { email: account?.email }));
    api("orders").then(setOrders);
  }, []);
  if (!account) return <Login />;
  if (!profile) return <p>Се вчитува профилот…</p>;
  return (
    <>
      <Head title="Мојот профил" copy={account.email} />
      <div className="layout profile-layout">
        <section className="panel">
          <Form
            action={async (d) => {
              await api("profile", "PUT", d);
              notify("Профилот е зачуван.");
            }}
          >
            <ProfileFields value={profile} cities={cities} />
          </Form>
        </section>
        <section className="panel">
          <p>
            <a className="text-link" href="#password">
              Промени лозинка
            </a>
          </p>
          <h2>Мои нарачки</h2>
          <OrdersTable data={orders} />
        </section>
      </div>
    </>
  );
}
const COLUMNS: Row = {
  month: "Месец",
  from: "Од",
  to: "До",
  orders: "Нарачки",
  aov: "AOV MKD",
  growthPercent: "Раст %",
  incidentShare: "Удел на пропусти",
  reductionPercent: "Намалување %",
  onTimeShare: "Удел навремени",
  eta_basis: "Основа за рокот",
  id: "Број",
  created_at: "Креирано",
  status: "Статус",
  delivery_fee: "Достава MKD",
  total: "Вкупно MKD",
  retained_products: "Задржани производи MKD",
  base_id: "Основна варијанта",
  related_id: "Додаток",
  priority: "Приоритет",
  active: "Активно",
  shown: "Прикажувања",
  accepted: "Прифаќања",
  skipped: "Прескокнувања",
  confirmed_units: "Потврдени парчиња",
  retained_revenue: "Задржан приход MKD",
  acceptanceRate: "Удел прифаќања",
  sku: "SKU",
  name: "Производ",
  on_hand: "Физичка",
  reserved: "Резервирана",
  damaged: "Оштетена",
  available: "Расположлива",
  due: "Обврска MKD",
  reported: "Пријавен откуп MKD",
  received: "Примени MKD",
  refunded: "Вратени MKD",
  proof_ref: "Доказ",
  outstanding: "Разлика MKD",
  tracking_no: "Број на пратка",
  eta: "Проценет рок",
  closed: "Затворена",
  shipment_status: "Достава",
  payment_status: "Наплата",
  age_days: "Старост денови",
  delivered_at: "Испорачана на",
  delivery_days: "Време денови",
  failed_attempts: "Неуспешни обиди",
  confirmed_incidents: "Потврдени пропусти",
  reasons: "Причини",
};
function Table({
  data,
  columns,
  action,
}: {
  data: Row[];
  columns?: Row;
  action?: (r: Row) => React.ReactNode;
}) {
  const cols =
    columns ||
    Object.fromEntries(
      Object.keys(data[0] || {}).map((k) => [k, COLUMNS[k] || k]),
    );
  const val = (x: any) =>
    x === null || x === undefined
      ? "—"
      : typeof x === "boolean"
        ? x
          ? "Да"
          : "Не"
        : typeof x === "object"
          ? JSON.stringify(x)
          : STATUS[x] || String(x);
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {Object.entries(cols).map(([key, label]) => (
              <th key={key}>{label as string}</th>
            ))}
            {action && <th>Акција</th>}
          </tr>
        </thead>
        <tbody>
          {data.map((r, i) => (
            <tr key={r.id || i}>
              {Object.keys(cols).map((k) => (
                <td key={k}>{val(r[k])}</td>
              ))}
              {action && <td>{action(r)}</td>}
            </tr>
          ))}
          {!data.length && (
            <tr>
              <td colSpan={Object.keys(cols).length + 1}>Нема податоци.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
const ADMIN_TABS: Row = {
  orders: "Нарачки",
  products: "Производи",
  stock: "Залихи",
  rules: "Препораки",
  imports: "Увоз",
  reports: "Извештаи",
  accounts: "Пристап",
  customers: "Купувачи",
  recovery: "Лозинки",
  settings: "Поставки",
  audit: "Дневник",
};
function Admin({ tab }: { tab: string }) {
  const { account } = useShop();
  if (account?.role !== "ADMIN")
    return (
      <>
        <ErrorBox error="За овој дел е потребна управителска сметка." />
        <Login />
      </>
    );
  return (
    <>
      <div className="admin-nav">
        {Object.entries(ADMIN_TABS).map(([k, v]) => (
          <a
            key={k}
            className={"chip " + (tab === k ? "active" : "")}
            href={"#admin/" + k}
          >
            {v as string}
          </a>
        ))}
      </div>
      <Head
        title={ADMIN_TABS[tab] || "Управување"}
        kicker="УПРАВИТЕЛ · ДОМДЕКОР"
        copy="Рачни деловни операции со демо податоци и евиденција на промените."
      />
      {tab === "orders" ? (
        <AdminOrders />
      ) : tab === "products" ? (
        <AdminProducts />
      ) : tab === "stock" ? (
        <AdminStock />
      ) : tab === "rules" ? (
        <AdminRules />
      ) : tab === "imports" ? (
        <AdminImports />
      ) : tab === "reports" ? (
        <Reports />
      ) : tab === "customers" ? (
        <CustomersAdmin />
      ) : tab === "accounts" ? (
        <Accounts />
      ) : tab === "recovery" ? (
        <RecoveryAdmin />
      ) : tab === "settings" ? (
        <Settings />
      ) : (
        <Audit />
      )}
    </>
  );
}
function AdminOrders() {
  const [data, setData] = useState<Row[]>([]);
  useEffect(() => {
    api("admin/orders").then(setData);
  }, []);
  return (
    <section className="panel">
      <p>
        <a className="button dark" href="/api/admin/courier.csv" download>
          Преземи CSV за курир
        </a>
      </p>
      <p className="hint">
        Извоз на пратките во подготовка. Ништо не се испраќа автоматски.
      </p>
      <OrdersTable data={data} />
    </section>
  );
}
function AdminOrder({ o, load }: { o: Row; load: () => Promise<any> }) {
  const { refresh } = useShop();
  const act = async (path: string, d: any = {}) => {
    await api("admin/orders/" + o.id + "/" + path, "POST", d);
    await load();
    await refresh();
  };
  return (
    <section className="admin-operations">
      <h2>Управување со ДД-{o.id}</h2>
      <div className="admin-grid">
        {!o.closed && NEXT[o.shipment_status]?.length > 0 && (
          <section className="panel">
            <h3>Курирски статус</h3>
            {o.shipment_status === "PREPARING" && (
              <p className="hint">
                Подготвена и спакувана нарачка останува „Во подготовка“ додека
                чека курир. Кога навистина ќе ја предадете, внесете број на
                пратка и забелешка и зачувајте „Предадена на курир“.
              </p>
            )}
            <Form
              action={(d) => act("shipment", d)}
              label="Запиши курирска промена"
            >
              <label>
                Следен статус
                <select name="status">
                  {[
                    ...NEXT[o.shipment_status],
                    ...(!["DELIVERED", "CANCELED", "RETURNED"].includes(
                      o.shipment_status,
                    )
                      ? [o.shipment_status]
                      : []),
                  ].map((s: string) => (
                    <option value={s} key={s}>
                      {s === o.shipment_status
                        ? s === "IN_TRANSIT"
                          ? "Доцнење / нов обид во транспорт"
                          : "Само ажурирање на рокот"
                        : STATUS[s]}
                    </option>
                  ))}
                </select>
              </label>
              <Field
                name="tracking_no"
                label="Број на пратка (за предавање)"
                required={o.shipment_status === "PREPARING"}
                value={o.tracking_no}
              />
              <Field
                name="eta"
                label="Нов проценет датум"
                type="date"
                value={o.eta}
                required={false}
              />
              <Field name="note" label="Проверена курирска информација" wide />
            </Form>
          </section>
        )}
        {o.shipment_status === "RETURNING" && !o.closed && (
          <section className="panel">
            <h3>Физички прием и проверка</h3>
            <Form
              action={(d) =>
                act("receive-return", {
                  note: d.note,
                  items: o.items
                    .map((i: Row) => ({
                      id: i.id,
                      good: Number(d["good_" + i.id]),
                      damaged: Number(d["damaged_" + i.id]),
                    }))
                    .filter((r: Row) => r.good + r.damaged > 0),
                })
              }
              label="Потврди прием на враќање"
            >
              {o.items.map((i: Row) => (
                <React.Fragment key={i.id}>
                  <p className="wide">
                    {i.name} · за враќање најмногу {i.qty - i.returned_qty}
                  </p>
                  <Field
                    name={"good_" + i.id}
                    label="Исправни"
                    type="number"
                    value={0}
                    min={0}
                  />
                  <Field
                    name={"damaged_" + i.id}
                    label="Оштетени"
                    type="number"
                    value={0}
                    min={0}
                  />
                </React.Fragment>
              ))}
              <Field name="note" label="Запис од физичка проверка" wide />
            </Form>
          </section>
        )}
        <section className="panel">
          <h3>Откуп и усогласување</h3>
          <Form
            action={(d) => act("payment", { ...d, amount: Number(d.amount) })}
            label="Заведи финансиски настан"
          >
            <label>
              Тип
              <select name="kind">
                <option value="REPORT">Пријавен откуп од курир</option>
                <option value="RECEIVE">Примен прилив со доказ</option>
                <option value="REFUND">Извршен поврат со доказ</option>
              </select>
            </label>
            <Field
              name="amount"
              label="Износ MKD"
              type="number"
              min={0.01}
              step="0.01"
            />
            <Field name="proof" label="Доказ / референца" wide />
          </Form>
          <p className="hint">
            Пријавениот откуп е тековен вкупен износ; приливите и повратите се
            поединечни настани.
          </p>
        </section>
        <section className="panel">
          <h3>Пријавен пропуст</h3>
          <Form
            action={(d) =>
              act("incidents", {
                reason: d.reason,
                confirmed: d.confirmed === "on",
              })
            }
            label="Евидентирај пропуст"
          >
            <Field name="reason" label="Причина / опис" wide />
            <label className="wide check">
              <input type="checkbox" name="confirmed" defaultChecked /> Потврден
              пропуст
            </label>
          </Form>
          {!o.closed &&
            ["DELIVERED", "RETURNED", "CANCELED"].includes(
              o.shipment_status,
            ) && (
              <Form action={() => act("close")} label="Затвори следење">
                <label className="wide check">
                  <input type="checkbox" required /> Нема отворен обид или
                  враќање.
                </label>
              </Form>
            )}
        </section>
      </div>
      <h3>Историја на наплата</h3>
      <Table
        data={o.payment_events.map((e: Row) => ({
          ...e,
          at:
            e.event_time_known === false
              ? "Запис од увоз: " + date(e.at)
              : date(e.at),
        }))}
        columns={{
          kind: "Тип",
          amount: "Износ MKD",
          at: "Датум",
          proof_ref: "Доказ",
        }}
      />
      <h3>Пријавени пропусти</h3>
      <Table
        data={o.incidents}
        columns={{ reason: "Причина", confirmed: "Потврден", at: "Датум" }}
      />
      <p>
        <a className="text-link" href="#admin/orders">
          ← Сите нарачки
        </a>
      </p>
    </section>
  );
}
function AdminProducts() {
  const { refresh, notify } = useShop(),
    [data, setData] = useState<Row[]>([]),
    [edit, setEdit] = useState<Row>({}),
    [revision, setRevision] = useState(0);
  const load = () => api("admin/products").then(setData);
  useEffect(() => {
    load();
  }, []);
  return (
    <div className="admin-grid">
      <section className="panel">
        <h2>{edit.id ? "Измени варијанта" : "Нов производ / варијанта"}</h2>
        <Form
          key={revision}
          action={async (d) => {
            const body = {
              ...d,
              price: Number(d.price),
              active: d.active === "on",
              variantActive: d.variantActive === "on",
              ...(d.productId ? { productId: Number(d.productId) } : {}),
            };
            await api(
              "admin/products" + (edit.id ? "/" + edit.id : ""),
              edit.id ? "PUT" : "POST",
              body,
            );
            await load();
            await refresh();
            notify("Каталогот е зачуван.");
            setEdit({});
            setRevision((r) => r + 1);
          }}
        >
          <Field name="name" label="Назив на производ" value={edit.name} wide />
          <Field name="category" label="Категорија" value={edit.category} />
          <Field name="sku" label="Единствено SKU" value={edit.sku} />
          <Field
            name="color"
            label="Боја"
            value={edit.color}
            required={false}
          />
          <Field
            name="size"
            label="Големина"
            value={edit.size}
            required={false}
          />
          <Field
            name="price"
            label="Цена MKD"
            type="number"
            min={0}
            step="0.01"
            value={edit.price}
          />
          {!edit.id && (
            <label>
              Постоен производ (нова варијанта)
              <select name="productId">
                <option value="">Нов производ</option>
                {Array.from(
                  new Map(data.map((p) => [p.product_id, p])).values(),
                ).map((p) => (
                  <option key={p.product_id} value={p.product_id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Field
            name="description"
            label="Опис"
            value={edit.description}
            required={false}
            wide
          />
          <ProductImageInput value={edit.image_url} />
          <label className="check">
            <input
              name="active"
              type="checkbox"
              defaultChecked={edit.active !== false}
            />{" "}
            Активен производ
          </label>
          <label className="check">
            <input
              name="variantActive"
              type="checkbox"
              defaultChecked={edit.variant_active !== false}
            />{" "}
            Активна варијанта
          </label>
        </Form>
        <p className="hint">
          Производ со историски нарачки се деактивира, наместо да се брише.
          Новата варијанта почнува без залиха.
        </p>
        <button
          className="outline"
          onClick={() => {
            setEdit({});
            setRevision((r) => r + 1);
          }}
        >
          Нов производ
        </button>
      </section>
      <section className="panel">
        <Table
          data={data}
          columns={{
            id: "ID",
            name: "Назив",
            sku: "SKU",
            price: "MKD",
            active: "Производ активен",
            variant_active: "Варијанта активна",
          }}
          action={(p) => (
            <button
              className="text-link"
              onClick={() => {
                setEdit(p);
                setRevision((r) => r + 1);
              }}
            >
              Измени
            </button>
          )}
        />
      </section>
    </div>
  );
}
function AdminStock() {
  const { notify, refresh } = useShop(),
    [data, setData] = useState<Row[]>([]),
    [events, setEvents] = useState<Row[]>([]);
  const load = async () => {
    setData(await api("admin/products"));
    setEvents(await api("admin/inventory-events"));
  };
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <div className="admin-grid">
        <section className="panel">
          <h2>Магацинско движење</h2>
          <Form
            action={async (d) => {
              await api("admin/inventory/" + d.id, "POST", {
                kind: d.kind,
                qty: Number(d.qty),
                note: d.note,
              });
              await load();
              await refresh();
              notify("Залихата е ажурирана.");
            }}
          >
            <label className="wide">
              Варијанта
              <select name="id">
                {data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Тип
              <select name="kind">
                <option value="RECEIVE">Прием</option>
                <option value="REMOVE">Корекција / издавање</option>
                <option value="DAMAGE">Оштетување</option>
                <option value="REPAIR">Исправни по проверка</option>
              </select>
            </label>
            <Field name="qty" label="Количина" type="number" min={1} />
            <Field name="note" label="Причина / документ" wide />
          </Form>
        </section>
        <section className="panel">
          <Table
            data={data}
            columns={{
              sku: "SKU",
              on_hand: "Физичка",
              reserved: "Резервирана",
              damaged: "Оштетена",
              available: "Расположлива",
            }}
          />
        </section>
      </div>
      <h2>Историја на залихи</h2>
      <Table
        data={events}
        columns={{
          at: "Датум",
          sku: "SKU",
          kind: "Тип",
          qty: "Количина",
          note: "Причина",
        }}
      />
    </>
  );
}
function AdminRules() {
  const [data, setData] = useState<Row[]>([]),
    [products, setProducts] = useState<Row[]>([]),
    [edit, setEdit] = useState<Row>({ priority: 1, active: true });
  const { notify } = useShop();
  const load = () => api("admin/rules").then(setData);
  useEffect(() => {
    load();
    api("admin/products").then(setProducts);
  }, []);
  return (
    <div className="admin-grid">
      <section className="panel">
        <Form
          key={JSON.stringify(edit)}
          action={async (d) => {
            await api("admin/rules", "PUT", {
              base_id: Number(d.base_id),
              related_id: Number(d.related_id),
              priority: Number(d.priority),
              active: d.active === "on",
            });
            await load();
            notify("Правилото е зачувано.");
          }}
        >
          <label>
            Основна варијанта
            <select name="base_id" defaultValue={edit.base_id}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku}
                </option>
              ))}
            </select>
          </label>
          <label>
            Додаток
            <select name="related_id" defaultValue={edit.related_id}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku}
                </option>
              ))}
            </select>
          </label>
          <Field
            name="priority"
            label="Приоритет (1 е прв)"
            type="number"
            min={1}
            value={edit.priority}
          />
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={edit.active} />{" "}
            Активно правило
          </label>
        </Form>
      </section>
      <section className="panel">
        <Table
          data={data}
          columns={{
            base_sku: "Основен SKU",
            related_sku: "Додаток SKU",
            priority: "Приоритет",
            active: "Активно",
          }}
          action={(r) => (
            <button className="text-link" onClick={() => setEdit(r)}>
              Измени
            </button>
          )}
        />
      </section>
    </div>
  );
}
const IMPORT_SAMPLE = JSON.stringify(
  {
    rows: [
      {
        entity: "product",
        sourceKey: "demo-import-01",
        payload: {
          sku: "DD-NEW-01",
          name: "Декоративен сад",
          category: "Украси",
          price: 850,
          onHand: 6,
          damaged: 0,
          image_url: "/static/planter.svg",
        },
      },
    ],
  },
  null,
  2,
);
function AdminImports() {
  const { refresh } = useShop(),
    [list, setList] = useState<Row[]>([]),
    [batch, setBatch] = useState<Row | null>(null),
    [content, setContent] = useState(IMPORT_SAMPLE),
    [format, setFormat] = useState("JSON");
  const load = () => api("admin/imports").then(setList);
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <section className="panel import-guide" aria-label="Како работи увозот">
        <h2>Пренос на постојни податоци</h2>
        <p>
          Пренесете го каталогот, купувачите и претходните нарачки од старата
          евиденција во ДомДекор.
        </p>
        <ol>
          <li>
            <strong>Изберете датотека:</strong> JSON или CSV со проверени
            изворни шифри.
          </li>
          <li>
            <strong>Провери без примена:</strong> прегледајте ги грешките,
            бројот на записи, залихите и износите. Податоците сè уште не се
            внесени.
          </li>
          <li>
            <strong>Одобри и примени:</strong> ако пакетот е исправен, потврдете
            го преносот. Системот зачувува резервна снимка и го применува
            пакетот целосно.
          </li>
        </ol>
        <p className="hint">
          За новопримена физичка стока користете „Залихи → Прием“. Истиот увозен
          пакет не може да се примени двапати.
        </p>
      </section>
      <div className="admin-grid">
        <section className="panel">
          <h2>Пробен увоз</h2>
          <p>
            Внесете извоз со стабилни изворни шифри. Поддржани се
            производи/варијанти, купувачи и историски/отворени нарачки.
            Следбеници не стануваат профили.
          </p>
          <Form
            action={async () => {
              const d =
                format === "CSV" ? { format, content } : JSON.parse(content);
              setBatch(await api("admin/imports/check", "POST", d));
              await load();
            }}
            label="Провери без примена"
          >
            <label>
              Формат
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option>JSON</option>
                <option>CSV</option>
              </select>
            </label>
            <label>
              Локален извоз
              <input
                type="file"
                accept=".json,.csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setContent(await f.text());
                    setFormat(f.name.endsWith(".csv") ? "CSV" : "JSON");
                  }
                }}
              />
            </label>
            <label className="wide">
              Содржина на извозот
              <textarea
                rows={16}
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </label>
          </Form>
        </section>
        <section className="panel">
          <h2>Пакети и резултати</h2>
          <Table
            data={list.map((b) => ({
              ...b,
              counts_summary: `${b.counts.rows ?? 0} записи · ${b.counts.errors ?? 0} грешки · ${b.counts.products ?? 0} производи · ${b.counts.customers ?? 0} купувачи · ${b.counts.orders ?? 0} нарачки`,
            }))}
            columns={{
              id: "Пакет",
              status: "Состојба",
              counts_summary: "Преглед",
            }}
            action={(r) => (
              <button
                className="text-link"
                onClick={() => api("admin/imports/" + r.id).then(setBatch)}
              >
                Преглед
              </button>
            )}
          />
          {batch && (
            <>
              <h3>
                Пакет {batch.id} · {batch.status}
              </h3>
              <p>
                Редови: {batch.counts.rows}; грешки: {batch.counts.errors};
                парчиња залиха: {batch.counts.stockUnits ?? 0}.<br />
                Вредност на нарачки: {money(batch.counts.orderTotal || 0)};
                примени: {money(batch.counts.received || 0)}; вратени:{" "}
                {money(batch.counts.refunded || 0)}.
              </p>
              <details>
                <summary>Провери ги содржините на редовите</summary>
                <pre className="import-detail">
                  {JSON.stringify(
                    batch.rows.map((r: Row) => ({
                      sourceKey: r.source_key,
                      type: r.entity_type,
                      data: r.payload,
                      error: r.error,
                    })),
                    null,
                    2,
                  )}
                </pre>
              </details>
              <Table
                data={batch.rows}
                columns={{
                  source_key: "Изворна шифра",
                  entity_type: "Тип",
                  error: "Грешка",
                  target_id: "Внесен ID",
                }}
              />
              {batch.status === "CHECKED" && (
                <Form
                  action={async (d) => {
                    await api("admin/imports/" + batch.id + "/apply", "POST", {
                      confirm: d.confirm === "on",
                    });
                    setBatch(await api("admin/imports/" + batch.id));
                    await load();
                    await refresh();
                  }}
                  label="Одобри и примени атомски"
                >
                  <label className="check wide">
                    <input name="confirm" type="checkbox" required /> Ги
                    проверив шифрите, залихите, броевите и износите; го
                    одобрувам преносот.
                  </label>
                </Form>
              )}
              {batch.status === "APPLIED" && (
                <a
                  className="button dark"
                  href={"/api/admin/imports/" + batch.id + "/backup"}
                  download
                >
                  Резервна снимка пред увоз
                </a>
              )}
            </>
          )}
          <p className="hint">
            Невалиден пакет не се применува. Неуспех при примена ги враќа сите
            промени во трансакцијата. Ист пакет не се применува повторно.
          </p>
        </section>
      </div>
    </>
  );
}
const REPORTS: Row = {
  goals: "Цели: првите шест месеци",
  sales: "Продажба и AOV",
  recommendations: "Ефект на препораки",
  orders: "Нарачки",
  stock: "Залихи",
  delivery: "Достава",
  payments: "Откуп и усогласување",
  incidents: "Пропусти",
};
const LABELS: Row = {
  orders: "Нарачки",
  nonCanceled: "Неоткажани",
  canceled: "Откажани",
  retainedProducts: "Задржана вредност MKD",
  aov: "Просечна вредност MKD",
  baselineAov: "Почетен AOV",
  growthPercent: "Раст %",
  targetGrowthPercent: "Целен раст %",
  definition: "Дефиниција",
  launchDate: "Датум на пуштање",
  baselineMonth: "Почетен месец",
  targetAov: "Целен AOV MKD",
  targetIncidentShare: "Целен удел на пропусти",
  lowStock: "Ниска залиха",
  scope: "Опфат",
  count: "Број",
  due: "Обврски MKD",
  reported: "Пријавен откуп MKD",
  received: "Примени MKD",
  refunded: "Вратени MKD",
  delivered: "Испорачани",
  onTimeShare: "Удел навремени",
  averageDays: "Просечни денови",
  affected: "Нарачки со пропуст",
  share: "Удел на пропусти",
  baselineShare: "Почетен удел",
  reductionPercent: "Намалување %",
  targetReductionPercent: "Целно намалување %",
};
function Reports() {
  const [kind, setKind] = useState("sales"),
    [from, setFrom] = useState("2020-01-01"),
    [to, setTo] = useState(new Date().toISOString().slice(0, 10)),
    [report, setReport] = useState<Row | null>(null),
    [error, setError] = useState("");
  async function load() {
    try {
      setReport(
        await api("admin/reports/" + kind + "?from=" + from + "&to=" + to),
      );
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, [kind]);
  return (
    <section className="panel">
      <div className="report-filters">
        <label>
          Извештај
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(REPORTS).map(([k, v]) => (
              <option value={k} key={k}>
                {v as string}
              </option>
            ))}
          </select>
        </label>
        <label>
          Од
          <input
            type="date"
            value={kind === "goals" ? report?.from || "" : from}
            disabled={kind === "goals"}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          До
          <input
            type="date"
            value={kind === "goals" ? report?.to || "" : to}
            disabled={kind === "goals"}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button className="button dark" onClick={load}>
          Прикажи
        </button>
      </div>
      <ErrorBox error={error} />
      {report && (
        <>
          <p className="hint">
            Пресек: {date(report.generatedAt)}. Нема податоци се прикажува со
            „—“. Почетните показатели ги потврдува управителот во поставките.
          </p>
          <div className="metrics">
            {Object.entries(report.summary).map(([k, v]) => (
              <div key={k}>
                <span>{LABELS[k] || k}</span>
                <strong>{v === null ? "—" : String(v)}</strong>
              </div>
            ))}
          </div>
          <p>
            <a
              className="outline"
              href={
                "/api/admin/reports/" +
                report.kind +
                "?from=" +
                report.from +
                "&to=" +
                report.to +
                "&format=csv"
              }
              download
            >
              Преземи го прикажаниот извештај CSV
            </a>
          </p>
          <Table data={report.rows} />
        </>
      )}
    </section>
  );
}
function CustomersAdmin() {
  const [customers, setCustomers] = useState<Row[]>([]),
    [accounts, setAccounts] = useState<Row[]>([]);
  const load = async () => {
    setCustomers(await api("admin/customers"));
    setAccounts(await api("admin/accounts"));
  };
  useEffect(() => {
    load();
  }, []);
  return (
    <div className="admin-grid">
      <section className="panel">
        <h2>Поврзи пренесена историја</h2>
        <p>
          По проверка на идентитетот, поврзете купувач од старата евиденција со
          неговата регистрирана сметка. Снимките на адресите и цените во
          нарачките се зачувуваат.
        </p>
        <Form
          label="Поврзи со сметката"
          action={async (d) => {
            await api("admin/customers/link", "POST", {
              customerId: Number(d.customerId),
              accountId: Number(d.accountId),
              verified: d.verified === "on",
              proof: d.proof,
            });
            await load();
          }}
        >
          <label className="wide">
            Пренесен купувач без сметка
            <select name="customerId">
              {customers
                .filter((c) => !c.account_id)
                .map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.id} · {c.name} · {c.email}
                  </option>
                ))}
            </select>
          </label>
          <label className="wide">
            Купувачка сметка
            <select name="accountId">
              {accounts
                .filter((a) => a.role === "CUSTOMER" && a.active)
                .map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.id} · {a.email}
                  </option>
                ))}
            </select>
          </label>
          <Field name="proof" label="Референца на проверка" wide />
          <label className="wide check">
            <input type="checkbox" name="verified" required /> Идентитетот и
            сопственоста на нарачките се проверени.
          </label>
        </Form>
      </section>
      <section className="panel">
        <Table
          data={customers}
          columns={{
            id: "ID",
            name: "Купувач",
            email: "Е-пошта",
            account_id: "Сметка",
            orders: "Нарачки",
          }}
        />
      </section>
    </div>
  );
}
function Accounts() {
  const [data, setData] = useState<Row[]>([]);
  const load = () => api("admin/accounts").then(setData);
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="panel">
      <p>
        Само управител одржува улоги и активност. Промената ги прекинува
        постојните сесии на избраната сметка.
      </p>
      <Table
        data={data}
        columns={{
          id: "ID",
          email: "Е-пошта",
          role: "Улога",
          active: "Активна",
        }}
        action={(r) => (
          <Form
            className="compact-form"
            action={async (d) => {
              await api("admin/accounts/" + r.id, "PUT", {
                role: d.role,
                active: d.active === "on",
              });
              await load();
            }}
            label="Примени"
          >
            <select
              name="role"
              defaultValue={r.role}
              aria-label={"Улога за " + r.email}
            >
              <option value="CUSTOMER">Купувач</option>
              <option value="ADMIN">Управител</option>
            </select>
            <label className="check">
              <input type="checkbox" name="active" defaultChecked={r.active} />{" "}
              Активна
            </label>
          </Form>
        )}
      />
    </section>
  );
}
function Settings() {
  const { refresh, notify } = useShop(),
    [settings, setSettings] = useState<Row | null>(null);
  useEffect(() => {
    api("admin/settings").then(setSettings);
  }, []);
  if (!settings) return <p>Се вчитува…</p>;
  return (
    <section className="panel narrow">
      <Form
        action={async (d) => {
          await api("admin/settings", "PUT", {
            delivery: {
              skopje: Number(d.skopje),
              other: Number(d.other),
              days: Number(d.days),
            },
            baseline: {
              aov: Number(d.aov),
              incidentShare: Number(d.incidentShare),
              month: d.month,
              launchDate: d.launchDate || null,
              verified: d.verified === "on",
            },
          });
          await refresh();
          notify("Поставките се зачувани.");
        }}
      >
        <h2>Достава</h2>
        <Field
          name="skopje"
          label="Скопје MKD"
          type="number"
          min={0}
          value={settings.delivery.skopje}
          step="0.01"
        />
        <Field
          name="other"
          label="Други места MKD"
          type="number"
          min={0}
          value={settings.delivery.other}
          step="0.01"
        />
        <Field
          name="days"
          label="Проценет рок (денови)"
          type="number"
          min={1}
          value={settings.delivery.days}
        />
        <h2>Проверена почетна евиденција</h2>
        <Field
          name="launchDate"
          label="Датум на пуштање на веб-продавницата"
          type="date"
          required={false}
          value={settings.baseline.launchDate}
        />
        <Field
          name="month"
          label="Месец пред миграција"
          type="month"
          required={false}
          value={settings.baseline.month}
        />
        <Field
          name="aov"
          label="Почетна просечна вредност на нарачка (AOV), MKD"
          type="number"
          min={0}
          step="0.01"
          value={settings.baseline.aov}
        />
        <p className="hint wide">
          AOV (Average Order Value) е просечна вредност на нарачка: вредност на
          невратените производи поделена со бројот на неоткажани нарачки, без
          достава. Тука внесете го показателот за месецот пред преминот на
          веб-продавницата. Пример: 50.000 ден. од производи ÷ 100 нарачки = 500
          ден. AOV; целта со раст од 10% е 550 ден. Ако немате проверена
          евиденција, оставете ја основата непотврдена.
        </p>
        <Field
          name="incidentShare"
          label="Почетен удел на пропусти (0–1)"
          type="number"
          min={0}
          step="0.0001"
          value={settings.baseline.incidentShare}
        />
        <label className="check wide">
          <input
            name="verified"
            type="checkbox"
            defaultChecked={settings.baseline.verified}
          />{" "}
          Почетните показатели се проверени според изворната евиденција.
        </label>
      </Form>
    </section>
  );
}
function Audit() {
  const [data, setData] = useState<Row[]>([]);
  useEffect(() => {
    api("admin/audit").then(setData);
  }, []);
  return (
    <section className="panel">
      <Table
        data={data}
        columns={{
          id: "ID",
          actor_id: "Управител",
          action: "Операција",
          detail: "Промена",
          at: "Датум",
        }}
      />
    </section>
  );
}
function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || "catalog"),
    [account, setAccount] = useState<Row | null>(null),
    [products, setProducts] = useState<Row[]>([]),
    [cart, setCartState] = useState<Row[]>([]),
    [cities, setCities] = useState<Row>({}),
    [delivery, setDelivery] = useState<Row>({
      skopje: 150,
      other: 200,
      days: 4,
    }),
    [sessionIssue, setSessionIssue] = useState(false),
    [recoverItems, setRecoverItems] = useState<Row[]>([]),
    [notice, setNotice] = useState(""),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  const notify = (s: string) => {
    setNotice(s);
    setTimeout(() => setNotice(""), 3500);
  };
  async function refresh() {
    const [c, k] = await Promise.all([api("catalog"), api("cart")]);
    setProducts(c.products);
    setCities(c.cities);
    setDelivery(c.delivery);
    setCartState(k.items);
  }
  useEffect(() => {
    (async () => {
      try {
        const a = await api("auth/me");
        setAccount(a.account);
        csrf = a.account?.csrf || "";
        await refresh();
        setReady(true);
      } catch (e: any) {
        setError(e.message);
      }
    })();
    const change = () => {
      setRoute(location.hash.slice(1) || "catalog");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    const expired = () => {
      setRecoverItems(
        cart.map((i) => ({
          id: i.id,
          qty: i.qty,
          recommendation_base: i.recommendation_base,
        })),
      );
      setSessionIssue(true);
      setAccount(null);
      csrf = "";
    };
    window.addEventListener("dd-session-expired", expired);
    return () => window.removeEventListener("dd-session-expired", expired);
  }, [cart]);
  useEffect(() => {
    if (account) setSessionIssue(false);
  }, [account]);
  async function setCart(items: Row[]) {
    await api("cart", "PUT", { items });
    sessionStorage.removeItem("dd.draft");
    await refresh();
  }
  async function add(id: number, base?: number) {
    const current = cart.find((i) => i.id === id);
    const items = cart.map((i) => ({
      id: i.id,
      qty: i.qty,
      recommendation_base: i.recommendation_base,
    }));
    if (current) items.find((i) => i.id === id)!.qty++;
    else
      items.push({
        id,
        qty: 1,
        recommendation_base:
          base && cart.some((i) => i.id === base) ? base : null,
      });
    await setCart(items);
    notify("Производот е додаден во кошничката.");
  }
  const [page, arg] = route.split("/");
  let content: React.ReactNode = null;
  if (!ready)
    content = error ? <ErrorBox error={error} /> : <p>Се вчитува DomDekor…</p>;
  else if (page === "cart") content = <Cart />;
  else if (page === "recommendation") content = <Recommendation />;
  else if (page === "payment") content = <Payment />;
  else if (page === "product") content = <Product id={Number(arg)} />;
  else if (page === "order" || page === "confirmation")
    content = <Order id={Number(arg)} confirmation={page === "confirmation"} />;
  else if (page === "delivery") content = <Track />;
  else if (page === "login" || page === "register")
    content = <Login register={page === "register"} />;
  else if (page === "recover") content = <Recovery />;
  else if (page === "password") content = <PasswordChange />;
  else if (page === "profile") content = <Profile />;
  else if (page === "admin") content = <Admin tab={arg || "orders"} />;
  else content = <Catalog />;
  return (
    <Context.Provider
      value={{
        account,
        setAccount,
        products,
        cart,
        cities,
        delivery,
        refresh,
        setCart,
        add,
        notify,
      }}
    >
      <a className="skip" href="#main">
        Кон содржината
      </a>
      <div className="topline">
        ЕДЕН ДОМ. ИЛЈАДА МАЛИ ПРИКАЗНИ.
        <span>
          Достава низ Северна Македонија · од {money(delivery.skopje)}
        </span>
      </div>
      <header>
        <a className="brand" href="#catalog">
          <span className="brand-icon" aria-hidden="true">
            ▱<br />▱
          </span>
          дом<span className="brand-light">декор</span>
        </a>
        <nav aria-label="Главна навигација">
          <a href="#catalog">Колекција</a>
          <a href="#delivery">Следење</a>
          {account?.role === "ADMIN" ? (
            <a href="#admin/orders">Управување</a>
          ) : (
            <a href={account ? "#profile" : "#login"}>
              {account ? "Мој профил" : "Најава"}
            </a>
          )}
        </nav>
        <div className="header-actions">
          <a className="outline" href="#cart">
            Кошничка <span>{cart.reduce((n, i) => n + i.qty, 0)}</span>
          </a>
          {account && (
            <button
              className="text-link"
              onClick={async () => {
                await api("auth/logout", "POST", {});
                csrf = "";
                setAccount(null);
                await refresh();
                go("catalog");
              }}
            >
              Одјави се
            </button>
          )}
        </div>
      </header>
      {sessionIssue && (
        <aside className="session-recovery" role="alert">
          <strong>Сесијата е истечена.</strong>
          <p>
            Најавете се повторно за зачуваната кошничка или продолжете со
            тековните ставки како гостин.
          </p>
          <div className="actions">
            <a className="button dark" href="#login">
              Најави се повторно
            </a>
            {recoverItems.length > 0 && (
              <button
                className="outline"
                onClick={async () => {
                  try {
                    await api("auth/logout", "POST", {});
                    csrf = "";
                    await api("cart", "PUT", { items: recoverItems });
                    setSessionIssue(false);
                    await refresh();
                    go("payment");
                  } catch (e: any) {
                    notify(e.message);
                  }
                }}
              >
                Продолжи како гостин
              </button>
            )}
          </div>
        </aside>
      )}
      <main id="main" key={route}>
        {content}
      </main>
      {notice && (
        <div className="react-notice" role="status">
          {notice}
        </div>
      )}
      <footer>
        <div>
          <a className="brand" href="#catalog">
            дом<span className="brand-light">декор</span>
          </a>
          <p>Мали детали. Топол дом.</p>
        </div>
        <p>
          Една продавница · еден магацин во Скопје
          <br />
          MKD · плаќање при достава
        </p>
      </footer>
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
