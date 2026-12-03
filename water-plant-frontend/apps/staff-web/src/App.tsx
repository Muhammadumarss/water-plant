import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ApiError, createApi, createHttpTransport, type MeDto } from "@wp/api-client";
import {
  BillsScreen,
  MessagesScreen,
  NO_CONNECTION,
  SaleScreen,
  StaffServicesProvider,
  can,
  fieldError,
  friendlyError,
  useStaffServices,
} from "@wp/staff-app";
import { BrandMark, FieldError, RequiredTag, describedBy } from "@wp/web-ui";

const SHIFT_KEY = "wp.cashShift"; // { id, userId }; never reuse one cashier's shift as another user
type Api = ReturnType<typeof createApi>;
type View = "sale" | "bills" | "messages";

const ROLE_LABEL: Record<string, string> = { OWNER: "Owner", CASHIER: "Cashier", OPERATOR: "Operator", RIDER: "Rider" };

function readShift(): { id: string; userId: string } | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SHIFT_KEY) ?? "null") as unknown;
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    return typeof record.id === "string" && typeof record.userId === "string"
      ? { id: record.id, userId: record.userId }
      : null;
  } catch {
    return null;
  }
}

function saveShift(id: string, userId: string) {
  sessionStorage.setItem(SHIFT_KEY, JSON.stringify({ id, userId }));
}

function clearShift() {
  sessionStorage.removeItem(SHIFT_KEY);
}

export function App({ queryClient }: Readonly<{ queryClient: QueryClient }>) {
  const [me, setMe] = useState<MeDto | null | undefined>(undefined);
  const [storedShift, setStoredShift] = useState(readShift);
  const [view, setView] = useState<View>("sale");

  const api = useMemo(() => {
    const transport = createHttpTransport({
      getCsrfToken: async () => (await createApi(createHttpTransport()).csrf()).csrf_token,
      onUnauthenticated: () => {
        queryClient.clear();
        clearShift();
        setStoredShift(null);
        setMe(null);
      },
    });
    return createApi(transport);
  }, [queryClient]);

  // Resolve the current session once, after the first render.
  useEffect(() => {
    let live = true;
    api.me().then(
      (user) => {
        if (!live) return;
        setStoredShift((current) => {
          if (current?.userId === user.user_id) return current;
          clearShift();
          return null;
        });
        setMe(user);
      },
      () => {
        if (!live) return;
        clearShift();
        setStoredShift(null);
        setMe(null);
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  if (me === undefined) {
    return (
      <div className="status" role="status">
        Loading…
      </div>
    );
  }

  if (me === null) return <SignIn api={api} onSignedIn={setMe} />;

  const canSell = can(me.capabilities, "sale.counter");
  const shiftId = storedShift?.userId === me.user_id ? storedShift.id : null;
  const canSeeMessages = can(me.capabilities, "notification.view", "notification.retry");
  const canRetry = can(me.capabilities, "notification.retry");
  // Bills are money: the same capability the backend asks for on the notice endpoint.
  const canSeeBills = can(me.capabilities, "payment.receive", "report.financial");
  const allowed: Record<View, boolean> = { sale: canSell, bills: canSeeBills, messages: canSeeMessages };
  const current: View = allowed[view] ? view : ((["sale", "bills", "messages"] as View[]).find((v) => allowed[v]) ?? "sale");

  async function signOut() {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    clearShift();
    setStoredShift(null);
    setMe(null);
  }

  function shiftLost() {
    clearShift();
    setStoredShift(null);
  }

  return (
    <StaffServicesProvider services={{ api, newOperationId: () => crypto.randomUUID() }}>
      <a className="skip" href="#main">
        Skip to main content
      </a>
      <header className="shell__bar">
        <div className="brand">
          <BrandMark />
          <p className="brand__name">{me.business.name}</p>
        </div>
        {(canSell || canSeeBills || canSeeMessages) && (
          <nav className="nav" aria-label="Main">
            {canSell && (
              <button type="button" className="nav__link" aria-current={current === "sale" ? "page" : undefined} onClick={() => setView("sale")}>
                New sale
              </button>
            )}
            {canSeeBills && (
              <button type="button" className="nav__link" aria-current={current === "bills" ? "page" : undefined} onClick={() => setView("bills")}>
                Bills
                <UnpaidCount />
              </button>
            )}
            {canSeeMessages && (
              <button
                type="button"
                className="nav__link"
                aria-current={current === "messages" ? "page" : undefined}
                onClick={() => setView("messages")}
              >
                Messages
                <ProblemCount />
              </button>
            )}
          </nav>
        )}
        <div className="shell__user">
          {shiftId && canSell && <span className="shift-chip">Shift open</span>}
          <p className="shell__who">
            <strong>{me.full_name}</strong>
            {ROLE_LABEL[me.role] ?? me.role}
          </p>
          <button type="button" className="btn btn--on-dark" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>

      <div id="main" tabIndex={-1}>
        {current === "messages" ? (
          <main>
            <MessagesScreen canRetry={canRetry} />
          </main>
        ) : current === "bills" ? (
          <main>
            <BillsScreen canMessage={canSeeBills} />
          </main>
        ) : !canSell ? (
          <main className="page page--narrow">
            <div className="alert alert--warn" role="alert">
              <p className="alert__title">You cannot make sales.</p>
              <p>Ask the owner if you need this.</p>
            </div>
          </main>
        ) : shiftId ? (
          <main>
            <SaleScreen cashShiftId={shiftId} onShiftLost={shiftLost} />
          </main>
        ) : (
          <OpenShift
            api={api}
            onOpened={(id) => {
              saveShift(id, me.user_id);
              setStoredShift({ id, userId: me.user_id });
            }}
          />
        )}
      </div>
    </StaffServicesProvider>
  );
}

/** Red count of messages that were not sent, so staff see problems from any screen. */
function ProblemCount() {
  const { api } = useStaffServices();
  const { data } = useQuery({
    queryKey: ["notifications", "problem-count"],
    queryFn: ({ signal }) => api.notifications({ problem: true, page: 1, pageSize: 1, signal }),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const n = data?.count ?? 0;
  if (!n) return null;
  return (
    <span className="nav__count num" aria-label={`${n} not sent`}>
      {n}
    </span>
  );
}

/** How many bills are not paid, so staff can see the money still to come from any screen. */
function UnpaidCount() {
  const { api } = useStaffServices();
  const { data } = useQuery({
    queryKey: ["invoices", "unpaid", "", 1],
    queryFn: ({ signal }) => api.invoices({ status: "UNPAID", page: 1, pageSize: 20, signal }),
    staleTime: 60_000,
    retry: false,
  });
  const n = data?.count ?? 0;
  if (!n) return null;
  return (
    <span className="nav__count num" aria-label={`${n} not paid`}>
      {n}
    </span>
  );
}

function Hero({ title, lead }: Readonly<{ title: string; lead: string }>) {
  return (
    <div className="gate__hero">
      <div className="brand" style={{ marginBlockEnd: 28 }}>
        <BrandMark />
        <p className="brand__name">Water Plant</p>
      </div>
      <h1>{title}</h1>
      <p>{lead}</p>
    </div>
  );
}

function SignIn({ api, onSignedIn }: Readonly<{ api: Api; onSignedIn: (me: MeDto) => void }>) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const userErr = tried && !username.trim() ? "Enter your username." : null;
  const passErr = tried && !password ? "Enter your password." : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (!username.trim() || !password) return;
    setBusy(true);
    try {
      onSignedIn(await api.login(username.trim(), password));
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 400 || err.status === 401 || err.status === 403) && err.code !== "THROTTLED"
          ? "Wrong username or password. Try again."
          : friendlyError(err, NO_CONNECTION),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gate">
      <Hero title="Water Plant staff" lead="Sign in to make sales and check messages." />
      <main className="gate__body" id="main">
        <form className="panel gate__form" onSubmit={submit} noValidate>
          <h2 className="panel__title">Sign in</h2>
          <div className="field">
            <label className="field__label" htmlFor="u">
              Username
              <RequiredTag />
            </label>
            <input
              id="u"
              className="input"
              name="username"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              aria-invalid={userErr ? true : undefined}
              aria-describedby={describedBy(userErr && "u-err")}
            />
            <FieldError id="u-err">{userErr}</FieldError>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="p">
              Password
              <RequiredTag />
            </label>
            <input
              id="p"
              className="input"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={passErr ? true : undefined}
              aria-describedby={describedBy(passErr && "p-err")}
            />
            <FieldError id="p-err">{passErr}</FieldError>
          </div>
          {error && (
            <div className="alert alert--error" role="alert">
              <p className="alert__title">Could not sign in.</p>
              <p>{error}</p>
            </div>
          )}
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </main>
    </div>
  );
}

const MONEY = /^\d+(\.\d{1,2})?$/;
const TILL_KEY = "wp.lastTill"; // last till used on this computer, so it is chosen for you next time

const opened = (iso: string) =>
  new Date(iso).toLocaleString("en-PK", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * The cashier picks a till by name. If they already have a shift open (for example after closing
 * the browser), they continue it with one click. Nobody types an ID.
 */
function OpenShift({ api, onOpened }: Readonly<{ api: Api; onOpened: (shiftId: string) => void }>) {
  const tills = useQuery({ queryKey: ["tills"], queryFn: () => api.tills(), retry: 1 });
  const [picked, setPicked] = useState<string | null>(() => localStorage.getItem(TILL_KEY));
  const [float, setFloat] = useState("0");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const list = tills.data?.results ?? [];
  const mine = list.find((t) => t.open_shift?.mine && t.open_shift.id);
  const free = list.filter((t) => !t.open_shift);
  // Use the remembered till if it is still free; with only one free till, choose it for the cashier.
  const tillId = free.some((t) => t.id === picked) ? picked : free.length === 1 ? free[0]!.id : null;

  const serverFields = error instanceof ApiError ? error.fields : undefined;
  const tillErr = tried && !tillId ? "Choose a till." : null;
  const floatErr = tried
    ? !MONEY.test(float.trim() || "0")
      ? "Enter a valid amount, like 500."
      : fieldError(serverFields, "opening_float")
    : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (!tillId || !MONEY.test(float.trim() || "0")) return;
    setBusy(true);
    try {
      const shift = await api.openShift(tillId, float.trim() || "0");
      localStorage.setItem(TILL_KEY, tillId);
      onOpened(shift.id);
    } catch (err) {
      setError(err);
      void tills.refetch(); // someone may have just opened this till
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gate">
      <Hero title="Start your shift" lead="Choose your till and count the cash in the drawer. Then you can start selling." />
      <main className="gate__body" id="main">
        {tills.isLoading ? (
          <div className="panel" role="status" aria-busy="true">
            <div className="skeleton" style={{ blockSize: 160 }} />
            <span className="sr-only">Loading tills…</span>
          </div>
        ) : tills.isError ? (
          <div className="alert alert--error" role="alert">
            <p className="alert__title">Tills did not load.</p>
            <p>{friendlyError(tills.error, NO_CONNECTION)}</p>
            <button type="button" className="btn btn--quiet" onClick={() => void tills.refetch()}>
              Try again
            </button>
          </div>
        ) : mine ? (
          <div className="panel gate__form">
            <h2 className="panel__title">Your shift is open</h2>
            <p>
              You opened <strong>{mine.name}</strong> at <span className="num">{opened(mine.open_shift!.opened_at)}</span>.
            </p>
            <button type="button" className="btn btn--primary btn--block" autoFocus onClick={() => onOpened(mine.open_shift!.id!)}>
              Continue shift
            </button>
          </div>
        ) : list.length === 0 ? (
          <div className="empty">
            <p className="empty__title">No tills yet.</p>
            <p>Ask the owner to add a till.</p>
          </div>
        ) : (
          <form className="panel gate__form" onSubmit={submit} noValidate>
            <h2 className="panel__title">Open shift</h2>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }} aria-describedby={describedBy(tillErr && "till-err")}>
              <legend className="field__label" style={{ marginBlockEnd: 6 }}>
                Till
                <RequiredTag />
              </legend>
              <div className="tiles">
                {list.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="tile"
                    aria-pressed={t.id === tillId}
                    disabled={!!t.open_shift}
                    onClick={() => setPicked(t.id)}
                  >
                    <span className="tile__name">{t.name}</span>
                    <span className="tile__mode">{t.open_shift ? `In use by ${t.open_shift.cashier_name}` : "Free"}</span>
                  </button>
                ))}
              </div>
              <FieldError id="till-err">{tillErr}</FieldError>
              {free.length === 0 && <p className="field__hint">All tills are in use. Ask the owner to close one.</p>}
            </fieldset>
            <div className="field">
              <label className="field__label" htmlFor="float">
                Cash in the drawer now (PKR)
                <RequiredTag />
              </label>
              <input
                id="float"
                className="input input--money"
                name="float"
                inputMode="decimal"
                autoFocus
                value={float}
                onChange={(e) => setFloat(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                aria-invalid={floatErr ? true : undefined}
                aria-describedby={describedBy(floatErr && "float-err", "float-hint")}
              />
              <FieldError id="float-err">{floatErr}</FieldError>
              <p className="field__hint" id="float-hint">
                Count the notes and coins. Enter 0 if the drawer is empty.
              </p>
            </div>
            {error != null && !floatErr && (
              <div className="alert alert--error" role="alert">
                <p className="alert__title">Shift not opened.</p>
                <p>
                  {error instanceof ApiError && error.code === "SHIFT_ALREADY_OPEN"
                    ? "Someone just opened this till. Choose another till."
                    : friendlyError(error, NO_CONNECTION)}
                </p>
              </div>
            )}
            <button type="submit" className="btn btn--primary btn--block" disabled={busy || free.length === 0}>
              {busy ? "Opening…" : "Open shift"}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
