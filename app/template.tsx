"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";

export default function Template({ children }: { children: ReactNode }) {
  return (
    <motion.div
      className="flex min-w-0 flex-1 flex-col"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: MOTION_DURATION.base, ease: MOTION_EASE }}
    >
      {children}
    </motion.div>
  );
}
