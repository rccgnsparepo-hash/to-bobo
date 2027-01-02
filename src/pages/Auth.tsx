import { useEffect, useState, useMemo, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { getAppOrigin } from "@/lib/appLinks";
import {
  motion,
  AnimatePresence,
  useMotionValue,
  useSpring,
  useTransform,
} from "framer-motion";
import { trigger3DToast } from "@/components/ui/Auth3DToast";
import {
  Mail,
  Lock,
  User,
  ArrowRight,
  Loader2,
  Sparkles,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
} from "lucide-react";
import { fireAuthConfetti } from "@/lib/confetti";
import { notificationAudio } from "@/lib/notificationAudio";

type StrengthResult = {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  barColor: string;
  textColor: string;
  checks: {
    length: boolean;
    upper: boolean;
    lower: boolean;
    number: boolean;
    symbol: boolean;
  };
};

const STRICT_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const BLOCKED_DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "throwaway.email",
  "yopmail.com",
  "trashmail.com",
  "fakeinbox.com",
  "getnada.com",
  "dispostable.com",
  "maildrop.cc",
  "sharklasers.com",
  "emailondeck.com",
]);

function evaluatePasswordStrength(pw: string): StrengthResult {
  const checks = {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /\d/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
  };
  let score = 0;
  if (pw.length >= 6) score = 1;
  const passed = [checks.length, checks.upper, checks.lower, checks.number, checks.symbol].filter(Boolean).length;
  if (pw.length >= 6) {
    score = Math.min(4, Math.max(1, Math.floor((passed / 5) * 4))) as 1 | 2 | 3 | 4;
  }
  if (!pw) {
    return { score: 0, label: "", barColor: "bg-secondary", textColor: "text-muted-foreground", checks };
  }
  if (passed <= 2 || !checks.length) {
    return { score: 1, label: "Weak", barColor: "bg-red-500", textColor: "text-red-700 dark:text-red-400", checks };
  }
  if (passed === 3) {
    return { score: 2, label: "Fair", barColor: "bg-amber-500", textColor: "text-amber-800 dark:text-amber-400", checks };
  }
  if (passed === 4) {
    return { score: 3, label: "Good", barColor: "bg-emerald-500", textColor: "text-emerald-700 dark:text-emerald-400", checks };
  }
  return { score: 4, label: "Strong", barColor: "bg-snap", textColor: "text-[#365314] dark:text-snap", checks };
}

type FeedbackState = {
  type: "error" | "success" | "warning" | "info";
  title: string;
  message: string;
  action?: {
    label: string;
    onClick: () => void;
  };
} | null;

export default function AuthPage() {
  const nav = useNavigate();
  const { session } = useAuth();
  const [params] = useSearchParams();
  const rawNext = params.get("next") ?? "";
  const next = /^\/(?!\/)/.test(rawNext) ? rawNext : "";
  const isExpiredRedirect = params.get("reason") === "expired";

  const [mode, setMode] = useState<"signin" | "signup">(isExpiredRedirect ? "signin" : "signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusStep, setStatusStep] = useState<string>("");
  const [feedback, setFeedback] = useState<FeedbackState>(() =>
    isExpiredRedirect
      ? {
          type: "warning",
          title: "Session Expired",
          message:
            "Please sign in again to reconnect your account and load your flicks, stories, and messages.",
        }
      : null,
  );
  const [isSuccessAnimated, setIsSuccessAnimated] = useState(false);
  const [successModal, setSuccessModal] = useState<{
    title: string;
    description: string;
    email: string;
    actionLabel?: string;
    onProceed: () => void;
  } | null>(null);

  const [showForgotModal, setShowForgotModal] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetCooldownSec, setResetCooldownSec] = useState(0);
  const [resetSubmittedOnce, setResetSubmittedOnce] = useState(false);

  // Recovery state for resetting password (handles both valid links and expired/invalid link params)
  const [recoveryLinkError, setRecoveryLinkError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const qp = new URLSearchParams(window.location.search);
    const hp = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const errCode = (qp.get("error_code") || hp.get("error_code") || "").toLowerCase();
    const err = (qp.get("error") || hp.get("error") || "").toLowerCase();
    const errDesc = (qp.get("error_description") || hp.get("error_description") || "").toLowerCase();
    if (!errCode && !err) return null;
    if (errCode === "otp_expired" || errDesc.includes("expired")) {
      return "This password reset link has expired or has already been used. Please request a fresh reset link below.";
    }
    if (err === "access_denied" || errDesc.includes("invalid")) {
      return "This password reset link is invalid or incomplete. Please request a new reset link.";
    }
    return "We couldn't verify this password reset link. Please request a new one to continue.";
  });
  const [isRecovery, setIsRecovery] = useState(() => {
    if (typeof window === "undefined") return false;
    const urlParams = new URLSearchParams(window.location.search);
    const hash = window.location.hash;
    const hasLinkErr =
      urlParams.has("error") ||
      urlParams.has("error_code") ||
      hash.includes("error=") ||
      hash.includes("error_code=");
    if (hasLinkErr) return false;
    return (
      urlParams.get("reset") === "true" ||
      hash.includes("type=recovery") ||
      urlParams.get("type") === "recovery"
    );
  });
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [updateBusy, setUpdateBusy] = useState(false);

  // Reveal password toggles & security helpers
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [shakeTick, setShakeTick] = useState(0);

  // Interactive 3D tilt & depth parallax motion values
  const cardMouseX = useMotionValue(0);
  const cardMouseY = useMotionValue(0);
  const smoothX = useSpring(cardMouseX, { stiffness: 180, damping: 22 });
  const smoothY = useSpring(cardMouseY, { stiffness: 180, damping: 22 });
  const cardRotateX = useTransform(smoothY, [-0.5, 0.5], [7, -7]);
  const cardRotateY = useTransform(smoothX, [-0.5, 0.5], [-8, 8]);
  const glowX = useTransform(smoothX, [-0.5, 0.5], ["10%", "90%"]);
  const glowY = useTransform(smoothY, [-0.5, 0.5], ["10%", "90%"]);
  const glowBackground = useTransform(
    [glowX, glowY],
    ([gx, gy]) => `radial-gradient(360px circle at ${gx} ${gy}, rgba(180,255,80,0.35), transparent 60%)`,
  );

  const brandMouseX = useMotionValue(0);
  const brandMouseY = useMotionValue(0);
  const brandSmoothX = useSpring(brandMouseX, { stiffness: 140, damping: 24 });
  const brandSmoothY = useSpring(brandMouseY, { stiffness: 140, damping: 24 });
  const brandDepthX = useTransform(brandSmoothX, [-0.5, 0.5], [-18, 18]);
  const brandDepthY = useTransform(brandSmoothY, [-0.5, 0.5], [-14, 14]);
  const brandRotateX = useTransform(brandSmoothY, [-0.5, 0.5], [5, -5]);
  const brandRotateY = useTransform(brandSmoothX, [-0.5, 0.5], [-6, 6]);

  const handleCardPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      cardMouseX.set((e.clientX - rect.left) / rect.width - 0.5);
      cardMouseY.set((e.clientY - rect.top) / rect.height - 0.5);
    },
    [cardMouseX, cardMouseY],
  );

  const handleCardPointerLeave = useCallback(() => {
    cardMouseX.set(0);
    cardMouseY.set(0);
  }, [cardMouseX, cardMouseY]);

  const handleBrandPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      brandMouseX.set((e.clientX - rect.left) / rect.width - 0.5);
      brandMouseY.set((e.clientY - rect.top) / rect.height - 0.5);
    },
    [brandMouseX, brandMouseY],
  );

  const handleBrandPointerLeave = useCallback(() => {
    brandMouseX.set(0);
    brandMouseY.set(0);
  }, [brandMouseX, brandMouseY]);

  const handlePasswordKeyEvent = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") {
      setCapsLockOn(e.getModifierState("CapsLock"));
    }
  }, []);

  const triggerShake = useCallback(() => setShakeTick((n) => n + 1), []);

  const activeStrength = useMemo(
    () => evaluatePasswordStrength(isRecovery ? newPassword : password),
    [isRecovery, newPassword, password],
  );

  // Cooldown timer for resend password reset email
  useEffect(() => {
    if (resetCooldownSec <= 0) return;
    const t = window.setTimeout(() => setResetCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [resetCooldownSec]);

  // Surface expired/invalid recovery link banner clearly and clean URL params
  useEffect(() => {
    if (!recoveryLinkError) return;
    setMode("signin");
    setFeedback({
      type: "warning",
      title: "Reset Link Expired or Invalid",
      message: recoveryLinkError,
      action: {
        label: "Request New Reset Link",
        onClick: () => setShowForgotModal(true),
      },
    });
    try {
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch {
      /* ignore */
    }
    setRecoveryLinkError(null);
  }, [recoveryLinkError]);

  useEffect(() => {
    const { data: authListener } = supabase.auth.onAuthStateChange(async (event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsRecovery(true);
        setFeedback({
          type: "info",
          title: "Create a New Password",
          message: "Choose a strong new password (8+ characters with uppercase, lowercase, a number, and a symbol).",
        });
      }
    });
    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  // When already signed in or when login finishes
  useEffect(() => {
    if (!session || isRecovery) return;
    if (!isSuccessAnimated) {
      trigger3DToast({
        type: "success",
        title: "Welcome back!",
        description: "You're safely signed into Flick.",
      });
      if (next) window.location.replace(next);
      else nav("/", { replace: true });
    }
  }, [session, isRecovery, nav, next, isSuccessAnimated]);

  const validateInputs = (): boolean => {
    setFeedback(null);
    const cleanEmail = email.trim().toLowerCase();
    const emailDomain = cleanEmail.split("@")[1] || "";

    if (!cleanEmail || !STRICT_EMAIL_REGEX.test(cleanEmail)) {
      triggerShake();
      setFeedback({
        type: "warning",
        title: "Invalid Email Address",
        message: "Please enter a real, properly formatted email address (e.g. name@gmail.com).",
      });
      trigger3DToast({
        type: "warning",
        title: "Invalid Email Address",
        description: "Please check your email address format.",
      });
      return false;
    }

    if (mode === "signup" && BLOCKED_DISPOSABLE_DOMAINS.has(emailDomain)) {
      triggerShake();
      setFeedback({
        type: "error",
        title: "Temporary Email Blocked",
        message: "Strict sign-up mode requires a permanent, verified email address (no disposable inbox domains).",
      });
      trigger3DToast({
        type: "error",
        title: "Temporary Email Blocked",
        description: "Please use your real personal or work email.",
      });
      return false;
    }

    if (mode === "signup") {
      const checks = evaluatePasswordStrength(password).checks;
      const missing: string[] = [];
      if (!checks.length) missing.push("8+ characters");
      if (!checks.upper) missing.push("an uppercase letter");
      if (!checks.lower) missing.push("a lowercase letter");
      if (!checks.number) missing.push("a number");
      if (!checks.symbol) missing.push("a symbol (!@#$%)");
      if (missing.length > 0) {
        triggerShake();
        setFeedback({
          type: "warning",
          title: "Stronger Password Required",
          message: `Strict mode requires: ${missing.join(", ")}.`,
        });
        trigger3DToast({
          type: "warning",
          title: "Weak Password",
          description: `Add ${missing[0]} to continue.`,
        });
        return false;
      }

      const cleanHandle = handle.trim().replace(/^@/, "").toLowerCase();
      if (cleanHandle.length < 3 || !/^[a-z0-9_.]{3,24}$/.test(cleanHandle)) {
        triggerShake();
        setFeedback({
          type: "warning",
          title: "Invalid Handle",
          message: "Use 3–24 letters, numbers, underscores, or dots for your @handle.",
        });
        trigger3DToast({
          type: "warning",
          title: "Invalid Handle",
          description: "Choose a clean @handle (3–24 characters).",
        });
        return false;
      }
    } else if (password.length < 6) {
      triggerShake();
      setFeedback({
        type: "warning",
        title: "Password Too Short",
        message: "Your password must contain at least 6 characters.",
      });
      trigger3DToast({
        type: "warning",
        title: "Password Too Short",
        description: "Password must be at least 6 characters.",
      });
      return false;
    }

    return true;
  };

  const executeSignUp = async () => {
    setBusy(true);
    setStatusStep("Registering profile & secure keys...");
    try {
      const cleanHandle = handle.trim().replace(/^@/, "").toLowerCase();
      const returnUrl = next ? `${getAppOrigin()}${next}` : getAppOrigin();

      const normalizedEmail = email.trim().toLowerCase();
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo: returnUrl,
          data: {
            handle: cleanHandle || normalizedEmail.split("@")[0].toLowerCase(),
            display_name: cleanHandle || normalizedEmail.split("@")[0],
          },
        },
      });

      if (error) throw error;

      // Safe profile provision in case database trigger is pending
      if (data.user) {
        try {
          await supabase
            .from("profiles")
            .upsert(
              {
                id: data.user.id,
                handle: cleanHandle || email.split("@")[0].toLowerCase(),
                display_name: cleanHandle || email.split("@")[0],
                avatar_url: `https://api.dicebear.com/7.x/identicon/svg?seed=${cleanHandle}`,
              },
              { onConflict: "id" }
            );
        } catch (profErr) {
          console.warn("Profile upsert notice:", profErr);
        }
      }

      // Sweet Success animation with confetti burst and Optimus Prime voice
      setIsSuccessAnimated(true);
      fireAuthConfetti();
      void notificationAudio.playWelcomeToFlickAudio();

      setSuccessModal({
        title: "Success!",
        description: data.session
          ? "Your Flick account was created and verified."
          : "We have sent an email verification to",
        email: email.trim(),
        actionLabel: data.session ? "PROCEED TO FLICK" : "GO TO SIGN IN",
        onProceed: () => {
          if (data.session) {
            if (next) window.location.replace(next);
            else nav("/", { replace: true });
          } else {
            setSuccessModal(null);
            setMode("signin");
            trigger3DToast({
              type: "success",
              title: "Verification Email Sent",
              description: "Please check your inbox or sign in with your credentials.",
            });
          }
        },
      });
    } catch (err: any) {
      triggerShake();
      setFeedback({
        type: "error",
        title: "Sign Up Failed",
        message: err.message || "Failed to create account. Please try again.",
      });
      trigger3DToast({
        type: "error",
        title: "Registration Failed",
        description: err.message || "Could not register account.",
      });
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || isSuccessAnimated) return;

    if (!validateInputs()) return;

    if (!navigator.onLine) {
      // Check if user has an existing cached offline session for this email
      try {
        const cached = localStorage.getItem("flick:offline_auth_session");
        if (cached && mode === "signin") {
          const parsed = JSON.parse(cached);
          if (
            parsed?.user?.email?.toLowerCase() === email.trim().toLowerCase() ||
            !email.trim()
          ) {
            setIsSuccessAnimated(true);
            fireAuthConfetti();
            setSuccessModal({
              title: "Success!",
              description: "Loaded your cached offline Flick profile and drafts.",
              email: parsed?.user?.email || email.trim(),
              actionLabel: "PROCEED OFFLINE",
              onProceed: () => {
                if (next) window.location.replace(next);
                else nav("/", { replace: true });
              },
            });
            return;
          }
        }
      } catch {}

      const errorState: FeedbackState = {
        type: "error",
        title: "No Internet Connection",
        message: "Check your WiFi or mobile network connection and try again.",
        action: {
          label: "Retry Now",
          onClick: () => void submit(e),
        },
      };
      setFeedback(errorState);
      trigger3DToast({
        type: "error",
        title: "Connection Failed",
        description: "Check your internet connection and try again.",
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    setStatusStep(mode === "signup" ? "Creating your Flick account..." : "Verifying credentials...");

    try {
      if (mode === "signup") {
        await executeSignUp();
      } else {
        setStatusStep("Authenticating session...");
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (error) throw error;

        // Sweet Success animation with confetti burst (as seen in video at 0:15!)
        setIsSuccessAnimated(true);
        fireAuthConfetti();

        setSuccessModal({
          title: "Success!",
          description: "You have securely authenticated into Flick.",
          email: email.trim(),
          actionLabel: "PROCEED",
          onProceed: () => {
            if (next) window.location.replace(next);
            else nav("/", { replace: true });
          },
        });
      }
    } catch (err: unknown) {
      setIsSuccessAnimated(false);
      triggerShake();
      const rawMsg = (err as Error).message || "";
      const lower = rawMsg.toLowerCase();

      let friendlyTitle = "Authentication Failed";
      let friendlyMessage = rawMsg || "Unable to complete request. Please try again.";

      if (lower.includes("invalid login credentials") || lower.includes("invalid grant")) {
        friendlyTitle = "Incorrect Email or Password";
        friendlyMessage =
          "The credentials you entered do not match any Flick account. Please double-check your email and password, or use 'Forgot password' below.";
      } else if (lower.includes("user already registered")) {
        friendlyTitle = "Account Already Exists";
        friendlyMessage =
          "An account with this email is already registered. Please switch to 'Sign In' to access your account.";
      } else if (lower.includes("rate limit") || lower.includes("too many requests")) {
        friendlyTitle = "Too Many Attempts";
        friendlyMessage =
          "For your security, please wait a minute before making another sign-in attempt.";
      } else if (lower.includes("network") || lower.includes("fetch")) {
        friendlyTitle = "Network Connection Issue";
        friendlyMessage =
          "Unable to reach the authentication gateway. Please check your internet connection.";
      } else if (lower.includes("security evaluation") || lower.includes("status 404")) {
        friendlyTitle = "Service Reconnected";
        friendlyMessage =
          "Security service was reconnected. Please tap 'Try Again' to complete your registration.";
      }

      setFeedback({
        type: "error",
        title: friendlyTitle,
        message: friendlyMessage,
        action: {
          label: "Try Again",
          onClick: () => {
            setFeedback(null);
          },
        },
      });

      trigger3DToast({
        type: "error",
        title: friendlyTitle,
        description: friendlyMessage,
        durationMs: 7000,
      });
    } finally {
      setBusy(false);
      setStatusStep("");
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetBusy || resetCooldownSec > 0) return;
    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!cleanEmail || !STRICT_EMAIL_REGEX.test(cleanEmail)) {
      triggerShake();
      setFeedback({
        type: "warning",
        title: "Invalid Email Address",
        message: "Please enter a valid email address so we can send reset instructions.",
      });
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setFeedback({
        type: "error",
        title: "No Internet Connection",
        message: "Please reconnect to the internet and try requesting a reset link again.",
      });
      return;
    }

    setResetBusy(true);
    try {
      const redirectUrl = `${getAppOrigin()}/auth?type=recovery`;
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: redirectUrl,
      });

      // Handle explicit network/rate-limit errors gracefully without exposing account existence
      if (error) {
        const lower = (error.message || "").toLowerCase();
        if (lower.includes("rate limit") || lower.includes("too many") || lower.includes("security purposes")) {
          setResetCooldownSec(60);
          setFeedback({
            type: "warning",
            title: "Please Wait Before Retrying",
            message: "Too many reset requests were sent recently. Please wait 60 seconds and try again.",
          });
          return;
        }
        if (lower.includes("network") || lower.includes("fetch")) {
          setFeedback({
            type: "error",
            title: "Connection Issue",
            message: "We couldn't reach our account service right now. Please check your connection and retry.",
          });
          return;
        }
      }

      // Generic anti-enumeration confirmation: never disclose whether an email exists
      setResetSubmittedOnce(true);
      setResetCooldownSec(60);
      setFeedback({
        type: "success",
        title: "Check Your Email",
        message:
          "If an account exists for that email address, we've sent password reset instructions. Be sure to check your spam or junk folder.",
      });
      trigger3DToast({
        type: "success",
        title: "Reset Instructions Sent",
        description: "Check your inbox (and spam folder) if an account matches that email.",
      });
    } catch {
      setFeedback({
        type: "error",
        title: "Couldn't Send Reset Link",
        message: "Something went wrong while requesting your reset link. Please try again shortly.",
      });
    } finally {
      setResetBusy(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const checks = evaluatePasswordStrength(newPassword).checks;
    const missing: string[] = [];
    if (!checks.length) missing.push("8+ characters");
    if (!checks.upper) missing.push("an uppercase letter");
    if (!checks.lower) missing.push("a lowercase letter");
    if (!checks.number) missing.push("a number");
    if (!checks.symbol) missing.push("a symbol (!@#$%)");

    if (missing.length > 0) {
      triggerShake();
      setFeedback({
        type: "warning",
        title: "Stronger Password Required",
        message: `Please include ${missing.join(", ")} in your new password.`,
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerShake();
      setFeedback({
        type: "error",
        title: "Passwords Do Not Match",
        message: "Please confirm that both passwords match exactly.",
      });
      return;
    }
    setUpdateBusy(true);
    try {
      const { data: sessionCheck } = await supabase.auth.getSession();
      if (!sessionCheck.session) {
        setIsRecovery(false);
        setMode("signin");
        setFeedback({
          type: "warning",
          title: "Reset Link Expired",
          message: "Your recovery session has expired or already been used. Please request a fresh reset link.",
          action: {
            label: "Request New Reset Link",
            onClick: () => setShowForgotModal(true),
          },
        });
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        const lower = (error.message || "").toLowerCase();
        if (lower.includes("expired") || lower.includes("invalid") || lower.includes("session")) {
          setIsRecovery(false);
          setMode("signin");
          setFeedback({
            type: "warning",
            title: "Reset Link Expired",
            message: "This recovery link is no longer valid. Please request a new password reset email.",
            action: {
              label: "Request New Reset Link",
              onClick: () => setShowForgotModal(true),
            },
          });
          return;
        }
        if (lower.includes("same") || lower.includes("different")) {
          setFeedback({
            type: "warning",
            title: "Choose a Different Password",
            message: "Your new password must be different from your previous password.",
          });
          return;
        }
        throw error;
      }

      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch {
        /* ignore */
      }
      fireAuthConfetti();
      setNewPassword("");
      setConfirmPassword("");
      setIsRecovery(false);
      setMode("signin");
      // End the temporary recovery session so user signs in cleanly with their new password
      await supabase.auth.signOut().catch(() => {});
      setFeedback({
        type: "success",
        title: "Password Updated",
        message: "Your password has been changed successfully. You can now sign in with your new password.",
      });
      trigger3DToast({
        type: "success",
        title: "Password Updated!",
        description: "Please sign in using your new password.",
      });
    } catch {
      triggerShake();
      setFeedback({
        type: "error",
        title: "Couldn't Update Password",
        message: "We were unable to update your password right now. Please try again or request a fresh reset link.",
      });
    } finally {
      setUpdateBusy(false);
    }
  };

  return (
    <main
      className="min-h-screen grid grid-cols-1 md:grid-cols-2 overflow-hidden bg-background"
      style={{ perspective: "1400px" }}
    >
      {/* Noir Brand Left Panel with 3D Depth Parallax */}
      <motion.section
        onPointerMove={handleBrandPointerMove}
        onPointerLeave={handleBrandPointerLeave}
        initial={{ x: "-18%", rotateY: 18, opacity: 0 }}
        animate={{ x: 0, rotateY: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        style={{ transformStyle: "preserve-3d", transformOrigin: "left center" }}
        className="surface-noir relative hidden md:flex flex-col justify-between p-12 overflow-hidden border-r border-white/10"
      >
        <motion.div style={{ rotateX: brandRotateX, rotateY: brandRotateY, transformStyle: "preserve-3d" }} className="relative z-10">
          <Link
            to="/"
            className="inline-flex items-center gap-3 font-display text-4xl text-snap tracking-tight group"
          >
            <motion.img
              whileHover={{ rotateY: 180, scale: 1.08 }}
              transition={{ duration: 0.55, type: "spring", stiffness: 260, damping: 18 }}
              src="/brand/logo.png"
              alt="Flick Logo"
              className="h-10 w-auto object-contain"
              style={{ transformStyle: "preserve-3d" }}
              onError={(e) => {
                (e.currentTarget as HTMLElement).style.display = "none";
              }}
            />
            <span>
              FLICK<span className="text-white">.</span>
            </span>
          </Link>
        </motion.div>

        <div
          className="absolute inset-0 bg-cover bg-center opacity-30 pointer-events-none mix-blend-luminosity"
          style={{ backgroundImage: "url('/brand/auth-template-1.png')" }}
        />

        {/* Animated 3D Depth Orbs */}
        <motion.div
          animate={{ y: [0, -18, 0], x: [0, 10, 0], scale: [1, 1.06, 1] }}
          transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
          className="absolute -left-32 top-1/4 w-[480px] h-[480px] rounded-full bg-snap/20 blur-[100px] pointer-events-none"
        />
        <motion.div
          animate={{ y: [0, 22, 0], x: [0, -14, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 11, repeat: Infinity, ease: "easeInOut" }}
          className="absolute -right-20 bottom-1/4 w-[360px] h-[360px] rounded-full bg-emerald-500/15 blur-[90px] pointer-events-none"
        />

        {/* Center 3D Parallax Hero Copy */}
        <motion.div
          style={{
            x: brandDepthX,
            y: brandDepthY,
            rotateX: brandRotateX,
            rotateY: brandRotateY,
            transformStyle: "preserve-3d",
          }}
          className="relative space-y-6 z-10 max-w-md"
        >
          <motion.div
            initial={{ opacity: 0, z: -40, y: 12 }}
            animate={{ opacity: 1, z: 0, y: 0 }}
            transition={{ delay: 0.25, duration: 0.55 }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-snap/15 border border-snap/30 text-snap text-xs font-bold tracking-wide shadow-lg shadow-snap/10"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Next-Gen Realtime Social &amp; Live Spaces</span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, rotateX: -22, y: 20 }}
            animate={{ opacity: 1, rotateX: 0, y: 0 }}
            transition={{ delay: 0.32, duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
            className="font-display text-6xl xl:text-7xl leading-[0.9] text-white"
            style={{ transformOrigin: "left bottom" }}
          >
            Share
            <br />
            moments
            <br />
            <span className="text-snap underline decoration-snap/40 underline-offset-8">
              instantly
            </span>
            .
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.45, duration: 0.5 }}
            className="text-white/70 text-sm leading-relaxed"
          >
            Fast moments, real conversations, zero clutter.
          </motion.p>
        </motion.div>

        <div className="relative text-[11px] uppercase tracking-[0.3em] text-white/50 z-10 flex items-center justify-between">
          <span>v2.2 · 2026 · Flick Engine</span>
          <span>End-to-End Realtime</span>
        </div>
      </motion.section>

      {/* Form Panel Right with Interactive 3D Tilt Card */}
      <motion.section
        onPointerMove={handleCardPointerMove}
        onPointerLeave={handleCardPointerLeave}
        initial={{ x: "18%", rotateY: -16, opacity: 0 }}
        animate={{ x: 0, rotateY: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        style={{ perspective: "1300px", transformOrigin: "right center" }}
        className="relative flex items-center justify-center p-4 sm:p-8 md:p-10 overflow-y-auto"
      >
        {/* Subtle Ambient Background Aura */}
        <motion.div
          animate={{ scale: [1, 1.08, 1], opacity: [0.14, 0.24, 0.14] }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-12 right-12 w-72 h-72 rounded-full bg-snap/25 blur-[90px] pointer-events-none"
        />

        <motion.div
          key={`shake-${shakeTick}`}
          animate={
            shakeTick > 0
              ? { x: [0, -10, 10, -7, 7, -3, 3, 0], rotateY: [0, -4, 4, -2, 2, 0] }
              : { x: 0 }
          }
          transition={{ duration: 0.42 }}
          style={{
            rotateX: cardRotateX,
            rotateY: cardRotateY,
            transformStyle: "preserve-3d",
          }}
          className="relative w-full max-w-md rounded-3xl border border-border/80 bg-card/85 backdrop-blur-2xl p-6 sm:p-8 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.45)] space-y-5 overflow-hidden"
        >
          {/* Specular pointer-follow highlight */}
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-10 dark:opacity-20"
            style={{ background: glowBackground }}
          />

          <div className="relative z-10 space-y-5">
            <div>
              <Link
                to="/"
                className="md:hidden inline-flex items-center gap-2.5 mb-5 font-display text-4xl text-[#365314] dark:text-snap"
              >
                <motion.img
                  whileTap={{ rotateY: 180 }}
                  transition={{ duration: 0.45 }}
                  src="/brand/logo.png"
                  alt="Flick Logo"
                  className="h-8 w-auto object-contain"
                  onError={(e) => {
                    (e.currentTarget as HTMLElement).style.display = "none";
                  }}
                />
                <span>
                  flick<span className="text-foreground">.</span>
                </span>
              </Link>

              {/* 3D Animated Tab Switcher */}
              {!isRecovery && (
                <div className="relative grid grid-cols-2 p-1 bg-secondary/80 rounded-2xl mb-5 border border-border">
                  <motion.div
                    layoutId="auth-mode-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className={`absolute inset-y-1 w-[calc(50%-4px)] rounded-xl bg-background shadow-md border border-border/60 ${
                      mode === "signin" ? "left-1" : "left-[calc(50%+3px)]"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setMode("signin");
                    }}
                    className={`relative z-10 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                      mode === "signin"
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setMode("signup");
                    }}
                    className={`relative z-10 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                      mode === "signup"
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Sign Up
                  </button>
                </div>
              )}

              <AnimatePresence mode="wait">
                <motion.div
                  key={isRecovery ? "hdr-recovery" : `hdr-${mode}`}
                  initial={{ opacity: 0, rotateX: -28, y: 8 }}
                  animate={{ opacity: 1, rotateX: 0, y: 0 }}
                  exit={{ opacity: 0, rotateX: 28, y: -8 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  style={{ transformOrigin: "center top" }}
                >
                  <span className="text-[11px] font-bold uppercase tracking-[0.25em] text-[#3f6212] dark:text-snap">
                    {isRecovery ? "Security" : mode === "signup" ? "Get Started" : "Welcome Back"}
                  </span>
                  <h2 className="font-display text-3xl md:text-4xl mt-1 tracking-tight text-foreground">
                    {isRecovery
                      ? "Set new password"
                      : mode === "signup"
                        ? "Create your account"
                        : "Sign in to Flick"}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1.5">
                    {isRecovery
                      ? "Enter and confirm your new secure account password below."
                      : mode === "signup"
                        ? "Join the network, connect with flickers and start sharing."
                        : "Enter your credentials to access your flicks and chats."}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* PROMINENT INLINE FEEDBACK BANNER */}
            <AnimatePresence mode="wait">
              {feedback && (
                <motion.div
                  key={feedback.title}
                  initial={{ opacity: 0, rotateX: -30, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, rotateX: 0, y: 0, scale: 1 }}
                  exit={{ opacity: 0, rotateX: 20, y: -8, scale: 0.96 }}
                  transition={{ type: "spring", stiffness: 450, damping: 26 }}
                  style={{ transformOrigin: "top center" }}
                  className={`p-4 rounded-2xl border backdrop-blur-xl relative overflow-hidden shadow-lg ${
                    feedback.type === "error"
                      ? "bg-red-50 border-red-300 text-red-950 shadow-red-500/10 dark:bg-red-500/15 dark:border-red-500/40 dark:text-red-100"
                      : feedback.type === "success"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-950 shadow-emerald-500/10 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-100"
                        : feedback.type === "warning"
                          ? "bg-amber-50 border-amber-300 text-amber-950 shadow-amber-500/10 dark:bg-amber-500/15 dark:border-amber-500/40 dark:text-amber-100"
                          : "bg-blue-50 border-blue-300 text-blue-950 shadow-blue-500/10 dark:bg-blue-500/15 dark:border-blue-500/40 dark:text-blue-100"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`p-1.5 rounded-xl shrink-0 ${
                        feedback.type === "error"
                          ? "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-400"
                          : feedback.type === "success"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
                            : feedback.type === "warning"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-400"
                              : "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400"
                      }`}
                    >
                      {feedback.type === "error" && <AlertCircle className="w-5 h-5" />}
                      {feedback.type === "success" && <CheckCircle2 className="w-5 h-5" />}
                      {feedback.type === "warning" && <AlertTriangle className="w-5 h-5" />}
                      {feedback.type === "info" && <Info className="w-5 h-5" />}
                    </div>

                    <div className="flex-1 min-w-0 pr-1">
                      <h4 className="font-bold text-sm leading-tight">{feedback.title}</h4>
                      <p className="text-xs mt-1 leading-relaxed opacity-90">{feedback.message}</p>

                      {feedback.action && (
                        <button
                          type="button"
                          onClick={feedback.action.onClick}
                          className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-foreground/10 hover:bg-foreground/15 text-foreground dark:bg-white/20 dark:hover:bg-white/30 dark:text-white transition active:scale-95 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{feedback.action.label}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 3D Flip Form Surface */}
            <div style={{ perspective: "1100px" }}>
              <AnimatePresence mode="wait">
                {isRecovery ? (
                  <motion.form
                    key="form-recovery"
                    initial={{ opacity: 0, rotateY: 22, scale: 0.96 }}
                    animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                    exit={{ opacity: 0, rotateY: -22, scale: 0.96 }}
                    transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                    style={{ transformStyle: "preserve-3d" }}
                    onSubmit={handleUpdatePassword}
                    className="space-y-4"
                  >
                    <div className="space-y-2">
                      <div className="relative">
                        <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showNewPassword ? "text" : "password"}
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          onKeyDown={handlePasswordKeyEvent}
                          onKeyUp={handlePasswordKeyEvent}
                          autoComplete="new-password"
                          placeholder="New strong password (8+ chars)"
                          className="w-full pl-10 pr-11 py-3 rounded-2xl bg-secondary/50 border border-border focus:outline-none focus:border-snap focus:ring-1 focus:ring-snap text-sm placeholder:text-muted-foreground transition"
                        />
                        <PasswordToggleButton
                          visible={showNewPassword}
                          onToggle={() => setShowNewPassword((v) => !v)}
                        />
                      </div>
                      {newPassword && <PasswordStrengthMeter strength={activeStrength} />}
                    </div>

                    <div className="space-y-1.5">
                      <div className="relative">
                        <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type={showConfirmPassword ? "text" : "password"}
                          required
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          onKeyDown={handlePasswordKeyEvent}
                          onKeyUp={handlePasswordKeyEvent}
                          autoComplete="new-password"
                          placeholder="Confirm new password"
                          className="w-full pl-10 pr-11 py-3 rounded-2xl bg-secondary/50 border border-border focus:outline-none focus:border-snap focus:ring-1 focus:ring-snap text-sm placeholder:text-muted-foreground transition"
                        />
                        <PasswordToggleButton
                          visible={showConfirmPassword}
                          onToggle={() => setShowConfirmPassword((v) => !v)}
                        />
                      </div>
                      {confirmPassword && (
                        <p
                          className={`text-[11px] font-medium px-1 flex items-center gap-1 ${
                            confirmPassword === newPassword ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-400"
                          }`}
                        >
                          {confirmPassword === newPassword ? (
                            <>
                              <Check className="w-3 h-3" /> Passwords match
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="w-3 h-3" /> Passwords do not match yet
                            </>
                          )}
                        </p>
                      )}
                    </div>

                    {capsLockOn && (
                      <p className="text-[11px] font-medium text-amber-800 dark:text-amber-400 flex items-center gap-1.5 px-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Caps Lock is on
                      </p>
                    )}

                    <motion.button
                      whileHover={{ y: -2, scale: 1.01 }}
                      whileTap={{ scale: 0.97, y: 1 }}
                      disabled={updateBusy}
                      type="submit"
                      className="w-full py-3.5 rounded-2xl bg-snap text-snap-foreground font-bold text-sm disabled:opacity-60 shadow-lg shadow-snap/25 flex items-center justify-center gap-2 hover:brightness-105 transition cursor-pointer"
                    >
                      {updateBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Updating password...</span>
                        </>
                      ) : (
                        <>
                          <span>Save New Password &amp; Continue</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </motion.button>

                    <div className="text-center pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsRecovery(false);
                          setMode("signin");
                        }}
                        className="text-xs text-muted-foreground hover:text-foreground transition underline-offset-4 hover:underline cursor-pointer"
                      >
                        Back to Sign In
                      </button>
                    </div>
                  </motion.form>
                ) : (
                  <motion.div
                    key={`panel-${mode}`}
                    initial={{ opacity: 0, rotateY: mode === "signup" ? -18 : 18, scale: 0.97 }}
                    animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                    exit={{ opacity: 0, rotateY: mode === "signup" ? 18 : -18, scale: 0.97 }}
                    transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                    style={{ transformStyle: "preserve-3d" }}
                    className="space-y-4"
                  >
                    {mode === "signup" && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-snap/15 dark:bg-snap/10 border border-snap/40 dark:border-snap/25 text-[#365314] dark:text-snap text-[11.5px] font-semibold">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>Strict email mode · Verified email &amp; strong password required</span>
                      </div>
                    )}

                    <form onSubmit={submit} className="space-y-3.5">
                      {mode === "signup" && (
                        <div className="space-y-1">
                          <div className="relative">
                            <User className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              required
                              autoComplete="username"
                              value={handle}
                              onChange={(e) =>
                                setHandle(
                                  e.target.value.replace(/[^a-zA-Z0-9_.@]/g, "").slice(0, 25),
                                )
                              }
                              placeholder="@handle (e.g. alex)"
                              className="w-full pl-10 pr-4 py-3 rounded-2xl bg-secondary/50 border border-border focus:outline-none focus:border-snap focus:ring-1 focus:ring-snap text-sm placeholder:text-muted-foreground transition"
                            />
                          </div>
                        </div>
                      )}

                      <div className="relative">
                        <Mail className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="email@example.com"
                          className="w-full pl-10 pr-4 py-3 rounded-2xl bg-secondary/50 border border-border focus:outline-none focus:border-snap focus:ring-1 focus:ring-snap text-sm placeholder:text-muted-foreground transition"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="relative">
                          <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={mode === "signup" ? 8 : 6}
                            autoComplete={mode === "signup" ? "new-password" : "current-password"}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            onKeyDown={handlePasswordKeyEvent}
                            onKeyUp={handlePasswordKeyEvent}
                            placeholder={
                              mode === "signup" ? "Create strong password (8+ chars)" : "Enter your password"
                            }
                            className="w-full pl-10 pr-11 py-3 rounded-2xl bg-secondary/50 border border-border focus:outline-none focus:border-snap focus:ring-1 focus:ring-snap text-sm placeholder:text-muted-foreground transition"
                          />
                          <PasswordToggleButton
                            visible={showPassword}
                            onToggle={() => setShowPassword((v) => !v)}
                          />
                        </div>

                        {capsLockOn && (
                          <p className="text-[11px] font-medium text-amber-800 dark:text-amber-400 flex items-center gap-1.5 px-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Caps Lock is on
                          </p>
                        )}

                        {mode === "signup" && password && (
                          <PasswordStrengthMeter strength={activeStrength} />
                        )}
                      </div>

                      {mode === "signin" && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              if (email.trim() && !resetEmail) setResetEmail(email.trim());
                              setShowForgotModal(true);
                            }}
                            className="text-xs text-[#3f6212] dark:text-snap hover:underline font-semibold cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        </div>
                      )}

                      {/* 3D Animated Morphing Submit Button */}
                      <motion.button
                        whileHover={{ y: -2, scale: 1.01 }}
                        whileTap={{ scale: 0.97, y: 1 }}
                        disabled={busy || isSuccessAnimated}
                        type="submit"
                        className={`w-full py-3.5 rounded-2xl font-bold text-sm shadow-lg flex items-center justify-center gap-2 transition-all duration-300 cursor-pointer ${
                          isSuccessAnimated
                            ? "bg-emerald-500 text-white shadow-emerald-500/40 scale-[1.02]"
                            : "bg-snap text-snap-foreground shadow-snap/25 hover:brightness-105 disabled:opacity-60"
                        }`}
                      >
                        {isSuccessAnimated ? (
                          <motion.div
                            initial={{ scale: 0.5, rotateY: -90, opacity: 0 }}
                            animate={{ scale: 1, rotateY: 0, opacity: 1 }}
                            transition={{ type: "spring", stiffness: 320, damping: 20 }}
                            className="flex items-center gap-2"
                          >
                            <Check className="w-5 h-5 text-white stroke-[3]" />
                            <span>Success! Welcome to Flick</span>
                          </motion.div>
                        ) : busy ? (
                          <div className="flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>{statusStep || "Processing..."}</span>
                          </div>
                        ) : (
                          <>
                            <span>{mode === "signup" ? "Create Flick Account" : "Sign in"}</span>
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </motion.button>
                    </form>

                    <div className="text-center pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setFeedback(null);
                          setMode(mode === "signup" ? "signin" : "signup");
                        }}
                        className="text-xs text-muted-foreground hover:text-foreground transition underline-offset-4 hover:underline cursor-pointer"
                      >
                        {mode === "signup"
                          ? "Already have an account? Sign in →"
                          : "New to Flick? Create an account →"}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </motion.div>
      </motion.section>

      {/* Forgot Password Modal with 3D Entrance */}
      <AnimatePresence>
        {showForgotModal && (
          <div
            className="fixed inset-0 z-[1000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            style={{ perspective: "1200px" }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, rotateX: -22, y: 20 }}
              animate={{ scale: 1, opacity: 1, rotateX: 0, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, rotateX: 16, y: 12 }}
              transition={{ type: "spring", stiffness: 360, damping: 26 }}
              className="w-full max-w-md bg-card border border-border rounded-3xl p-6 shadow-2xl relative"
            >
              <div className="flex items-center gap-2 mb-2">
                <div className="w-9 h-9 rounded-xl bg-snap/15 border border-snap/35 text-[#365314] dark:text-snap flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-lg">Reset Password</h3>
                  <p className="text-xs text-muted-foreground">Enter your registered email</p>
                </div>
              </div>
              <form onSubmit={handleResetPassword} className="space-y-4 mt-4">
                {resetSubmittedOnce && (
                  <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                    If an account exists for that email address, we&apos;ve sent password reset instructions. Please check your inbox and spam folder.
                  </div>
                )}
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  autoComplete="email"
                  className="w-full px-4 py-3 rounded-2xl bg-secondary border border-border text-sm focus:outline-none focus:ring-1 focus:ring-snap"
                />
                <p className="text-[11px] text-muted-foreground px-1">
                  For your security, reset links expire after use and we won&apos;t confirm whether an email is registered.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotModal(false);
                      setResetSubmittedOnce(false);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-secondary font-semibold text-xs hover:bg-secondary/70 transition cursor-pointer"
                  >
                    {resetSubmittedOnce ? "Back to Sign In" : "Cancel"}
                  </button>
                  <button
                    type="submit"
                    disabled={resetBusy || resetCooldownSec > 0}
                    className="flex-1 py-2.5 rounded-xl bg-snap text-snap-foreground font-bold text-xs hover:brightness-105 transition disabled:opacity-60 cursor-pointer"
                  >
                    {resetBusy
                      ? "Sending..."
                      : resetCooldownSec > 0
                        ? `Resend in ${resetCooldownSec}s`
                        : resetSubmittedOnce
                          ? "Resend Link"
                          : "Send Reset Link"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 3D Animated Success Modal */}
      <AnimatePresence>
        {successModal && (
          <div
            className="fixed inset-0 z-[1100] bg-black/85 backdrop-blur-xl flex items-center justify-center p-4"
            style={{ perspective: "1200px" }}
          >
            <motion.div
              initial={{ scale: 0.84, opacity: 0, rotateX: -24, y: 28 }}
              animate={{ scale: 1, opacity: 1, rotateX: 0, y: 0 }}
              exit={{ scale: 0.88, opacity: 0, rotateX: 16, y: 16 }}
              transition={{ type: "spring", stiffness: 420, damping: 28 }}
              style={{
                background: "linear-gradient(165deg, #10b981 0%, #065f46 58%, #022c22 100%)",
                boxShadow: "0 25px 60px -15px rgba(16, 185, 129, 0.55)",
                transformStyle: "preserve-3d",
              }}
              className="w-full max-w-sm rounded-[32px] p-8 shadow-2xl relative overflow-hidden text-center text-white border border-white/15"
            >
              <div className="absolute top-4 left-6 w-8 h-8 rounded-full border border-white/20 opacity-40 pointer-events-none" />
              <div className="absolute top-12 right-6 w-5 h-5 rotate-45 border-2 border-white/20 opacity-30 pointer-events-none" />
              <div className="absolute bottom-16 left-8 w-3 h-3 rounded-full bg-white/30 pointer-events-none" />
              <div className="absolute bottom-20 right-10 w-4 h-4 rotate-12 border border-white/25 pointer-events-none" />

              <h3 className="font-display text-3xl font-extrabold tracking-tight mb-6">
                {successModal.title}
              </h3>

              {/* 3D Rotating Checkmark Badge */}
              <div className="relative mx-auto w-32 h-32 flex items-center justify-center mb-6">
                <div className="absolute inset-0 bg-white/10 rounded-3xl rotate-6 blur-sm" />
                <div className="absolute inset-0 bg-white/15 rounded-3xl -rotate-3" />
                <motion.div
                  initial={{ rotateY: -180, scale: 0.6 }}
                  animate={{ rotateY: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 220, damping: 16, delay: 0.08 }}
                  whileHover={{ rotateY: 18, scale: 1.06 }}
                  className="relative w-28 h-28 bg-white rounded-3xl shadow-2xl flex items-center justify-center"
                >
                  <Check className="w-16 h-16 text-emerald-600 stroke-[3.5]" />
                </motion.div>
              </div>

              <div className="space-y-1 mb-8">
                <p className="text-sm text-white/85 font-medium leading-relaxed">
                  {successModal.description}
                </p>
                {successModal.email && (
                  <p className="text-sm font-bold text-white tracking-wide break-all">
                    {successModal.email}
                  </p>
                )}
              </div>

              <motion.button
                whileHover={{ y: -2, scale: 1.01 }}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={successModal.onProceed}
                className="w-full py-4 rounded-2xl bg-[#051a13] hover:bg-[#020f0b] text-white font-extrabold text-sm tracking-wider uppercase transition shadow-xl cursor-pointer"
              >
                {successModal.actionLabel || "PROCEED"}
              </motion.button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </main>
  );
}

function PasswordToggleButton({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <motion.button
      type="button"
      onClick={onToggle}
      whileTap={{ scale: 0.85 }}
      aria-label={visible ? "Hide password" : "Show password"}
      aria-pressed={visible}
      title={visible ? "Hide password" : "Show password"}
      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl grid place-items-center text-muted-foreground hover:text-foreground dark:hover:text-snap hover:bg-secondary/80 transition cursor-pointer"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={visible ? "open" : "closed"}
          initial={{ rotateY: -90, opacity: 0, scale: 0.7 }}
          animate={{ rotateY: 0, opacity: 1, scale: 1 }}
          exit={{ rotateY: 90, opacity: 0, scale: 0.7 }}
          transition={{ duration: 0.16 }}
          className="inline-flex"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function PasswordStrengthMeter({ strength }: { strength: StrengthResult }) {
  return (
    <div className="space-y-1.5 px-1">
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4].map((step) => (
          <div
            key={step}
            className="h-1.5 flex-1 rounded-full bg-secondary overflow-hidden"
          >
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: strength.score >= step ? 1 : 0 }}
              transition={{ duration: 0.25 }}
              style={{ transformOrigin: "left" }}
              className={`h-full w-full ${strength.barColor}`}
            />
          </div>
        ))}
        <span className={`text-[10px] font-bold uppercase tracking-wider w-12 text-right ${strength.textColor}`}>
          {strength.label}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        {[
          { ok: strength.checks.length, label: "8+ chars" },
          { ok: strength.checks.upper, label: "Uppercase" },
          { ok: strength.checks.lower, label: "Lowercase" },
          { ok: strength.checks.number, label: "Number" },
          { ok: strength.checks.symbol, label: "Symbol" },
        ].map((req) => (
          <span
            key={req.label}
            className={`inline-flex items-center gap-1 transition ${req.ok ? "text-emerald-700 dark:text-emerald-400 font-semibold" : ""}`}
          >
            <Check className={`w-2.5 h-2.5 ${req.ok ? "opacity-100" : "opacity-30"}`} />
            {req.label}
          </span>
        ))}
      </div>
    </div>
  );
}
