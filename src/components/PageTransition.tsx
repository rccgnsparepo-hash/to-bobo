import { motion } from "framer-motion";
import { useLocation } from "react-router-dom";
import type { ReactNode } from "react";

const pageVariants = {
  initial: {
    opacity: 0,
  },
  animate: {
    opacity: 1,
    transition: {
      duration: 0.22,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
  exit: {
    opacity: 0,
    transition: {
      duration: 0.15,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
};

export function PageTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const isFullBleed =
    pathname.startsWith("/messages") ||
    pathname.startsWith("/stories/new") ||
    pathname === "/camera";

  return (
    <motion.div
      key={pathname}
      variants={pageVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className={
        isFullBleed
          ? "h-full min-h-0 w-full flex-1 flex flex-col overflow-hidden"
          : "min-h-full w-full flex-1 flex flex-col"
      }
    >
      {children}
    </motion.div>
  );
}