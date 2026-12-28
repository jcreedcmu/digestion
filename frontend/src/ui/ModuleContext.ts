// What components inside a module view know about the module being shown.

import { createContext, useContext } from 'react';
import type { Decl, DeclRef } from '../query/types.ts';

export interface ModuleInfo {
  module: string;
  /** Declarations this module defines or references, by id. */
  names: Record<number, DeclRef>;
  /** Declarations this module defines, by id. */
  decls: Map<number, Decl>;
}

export const ModuleContext = createContext<ModuleInfo | null>(null);
export const useModuleInfo = () => useContext(ModuleContext);
