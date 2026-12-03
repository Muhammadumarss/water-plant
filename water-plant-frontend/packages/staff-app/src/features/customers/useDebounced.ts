import { useEffect, useState } from "react";

/** The value, but only after it stops changing for `ms`. Keeps search from asking the server on every key. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}
