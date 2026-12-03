import { createContext, useContext, type ReactNode } from "react";
import type { Api } from "@wp/api-client";

/** Host-injected services. staff-app never imports Electron, Node or Next. */
export interface StaffServices {
  api: Api;
  newOperationId: () => string;
}

const Ctx = createContext<StaffServices | null>(null);

export function StaffServicesProvider({ services, children }: { services: StaffServices; children: ReactNode }) {
  return <Ctx.Provider value={services}>{children}</Ctx.Provider>;
}

export function useStaffServices(): StaffServices {
  const value = useContext(Ctx);
  if (!value) throw new Error("StaffServicesProvider is missing.");
  return value;
}
