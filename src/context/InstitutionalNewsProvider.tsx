import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { isUserVerified } from "@/lib/verification";
import {
  INSTITUTION_NEWS_CATEGORIES,
  encodeInstitutionalNewsPost,
  fetchFollowedNewsCategories,
  fetchInstitutionProfile,
  getCategoryMeta,
  isInstitutionalNewsPost,
  parseInstitutionalNewsPost,
  readLocalFollowedNewsCategories,
  readLocalInstitutionProfile,
  saveFollowedNewsCategories,
  saveInstitutionProfile,
  type InstitutionCategoryMeta,
  type InstitutionNewsCategoryId,
  type InstitutionProfile,
  type InstitutionType,
  type NewsUrgency,
  type ParsedInstitutionalNews,
} from "@/lib/institutionalNews";
import { toast } from "sonner";

export type HomeNewsCategoryFilter =
  | "none"
  | "all_news"
  | "followed"
  | InstitutionNewsCategoryId;

export interface InstitutionalNewsContextValue {
  categories: InstitutionCategoryMeta[];
  institutionProfile: InstitutionProfile | null;
  loadingProfile: boolean;
  isDesignatedInstitution: boolean;
  activateInstitutionAccount: (input: {
    institutionName: string;
    institutionType: InstitutionType;
    defaultCategory: InstitutionNewsCategoryId;
  }) => Promise<InstitutionProfile | null>;
  deactivateInstitutionAccount: () => Promise<void>;
  followedCategories: InstitutionNewsCategoryId[];
  loadingFollows: boolean;
  isFollowingCategory: (category: InstitutionNewsCategoryId) => boolean;
  toggleFollowCategory: (category: InstitutionNewsCategoryId) => Promise<boolean>;
  setFollowedCategoriesBulk: (categories: InstitutionNewsCategoryId[]) => Promise<void>;
  homeCategoryFilter: HomeNewsCategoryFilter;
  setHomeCategoryFilter: (filter: HomeNewsCategoryFilter) => void;
  encodeNewsPost: (input: {
    category: InstitutionNewsCategoryId;
    urgency: NewsUrgency;
    headline: string;
    body: string;
    institutionName?: string;
    institutionType?: string;
  }) => string;
  parseNewsPost: (content: string | null | undefined) => ParsedInstitutionalNews | null;
  isNewsPost: (content: string | null | undefined) => boolean;
}

const InstitutionalNewsContext = createContext<InstitutionalNewsContextValue | null>(null);

export function InstitutionalNewsProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth();
  const userId = user?.id ?? null;

  const [institutionProfile, setInstitutionProfile] = useState<InstitutionProfile | null>(() =>
    readLocalInstitutionProfile(userId)
  );
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [followedCategories, setFollowedCategories] = useState<InstitutionNewsCategoryId[]>(() =>
    readLocalFollowedNewsCategories(userId)
  );
  const [loadingFollows, setLoadingFollows] = useState(false);

  const [homeCategoryFilter, setHomeCategoryFilter] = useState<HomeNewsCategoryFilter>("none");

  useEffect(() => {
    if (!userId) {
      setInstitutionProfile(null);
      setFollowedCategories([]);
      setHomeCategoryFilter("none");
      return;
    }

    let active = true;
    setInstitutionProfile(readLocalInstitutionProfile(userId));
    setFollowedCategories(readLocalFollowedNewsCategories(userId));
    setLoadingProfile(true);
    setLoadingFollows(true);

    void fetchInstitutionProfile(userId)
      .then((res) => {
        if (active && res) setInstitutionProfile(res);
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });

    void fetchFollowedNewsCategories(userId)
      .then((cats) => {
        if (active) setFollowedCategories(cats);
      })
      .finally(() => {
        if (active) setLoadingFollows(false);
      });

    const onInstUpdated = (e: Event) => {
      const detail = (e as CustomEvent<InstitutionProfile>).detail;
      if (detail) setInstitutionProfile(detail);
    };
    const onCatsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<InstitutionNewsCategoryId[]>).detail;
      if (Array.isArray(detail)) setFollowedCategories(detail);
    };

    window.addEventListener("flick:institution-updated", onInstUpdated);
    window.addEventListener("flick:news-categories-updated", onCatsUpdated);
    return () => {
      active = false;
      window.removeEventListener("flick:institution-updated", onInstUpdated);
      window.removeEventListener("flick:news-categories-updated", onCatsUpdated);
    };
  }, [userId]);

  // Designated institution accounts: active Institution Desk profile OR verified institution account
  const isDesignatedInstitution = useMemo(() => {
    if (!userId) return false;
    if (institutionProfile?.enabled && institutionProfile.institutionName.trim().length > 0) {
      return true;
    }
    const verifiedAccount = Boolean(
      isUserVerified(userId) ||
        profile?.is_verified ||
        (profile as unknown as { verified?: boolean })?.verified
    );
    return Boolean(verifiedAccount && institutionProfile?.enabled !== false && institutionProfile?.institutionName);
  }, [userId, institutionProfile, profile]);

  const activateInstitutionAccount = useCallback(
    async (input: {
      institutionName: string;
      institutionType: InstitutionType;
      defaultCategory: InstitutionNewsCategoryId;
    }): Promise<InstitutionProfile | null> => {
      if (!userId) {
        toast.error("Please sign in to designate an institution account");
        return null;
      }
      const clean = input.institutionName.trim();
      if (!clean) {
        toast.error("Enter an institution or organization name");
        return null;
      }
      const saved = await saveInstitutionProfile(userId, {
        enabled: true,
        institutionName: clean,
        institutionType: input.institutionType,
        defaultCategory: input.defaultCategory,
      });
      setInstitutionProfile(saved);
      return saved;
    },
    [userId]
  );

  const deactivateInstitutionAccount = useCallback(async () => {
    if (!userId || !institutionProfile) return;
    const saved = await saveInstitutionProfile(userId, {
      ...institutionProfile,
      enabled: false,
    });
    setInstitutionProfile(saved);
    toast.info("Institution publishing desk paused");
  }, [userId, institutionProfile]);

  const isFollowingCategory = useCallback(
    (category: InstitutionNewsCategoryId) => followedCategories.includes(category),
    [followedCategories]
  );

  const toggleFollowCategory = useCallback(
    async (category: InstitutionNewsCategoryId): Promise<boolean> => {
      if (!userId) {
        toast.error("Sign in to follow institutional news categories");
        return false;
      }
      const currentlyFollowed = followedCategories.includes(category);
      const next = currentlyFollowed
        ? followedCategories.filter((c) => c !== category)
        : [...followedCategories, category];

      setFollowedCategories(next);
      const saved = await saveFollowedNewsCategories(userId, next);
      setFollowedCategories(saved);

      const meta = getCategoryMeta(category);
      if (currentlyFollowed) {
        toast.info(`Unfollowed ${meta.label}`);
      } else {
        toast.success(`Following ${meta.label} news updates`);
      }
      return !currentlyFollowed;
    },
    [userId, followedCategories]
  );

  const setFollowedCategoriesBulk = useCallback(
    async (categories: InstitutionNewsCategoryId[]) => {
      if (!userId) return;
      setFollowedCategories(categories);
      const saved = await saveFollowedNewsCategories(userId, categories);
      setFollowedCategories(saved);
    },
    [userId]
  );

  const encodeNewsPost = useCallback(
    (input: {
      category: InstitutionNewsCategoryId;
      urgency: NewsUrgency;
      headline: string;
      body: string;
      institutionName?: string;
      institutionType?: string;
    }) => {
      return encodeInstitutionalNewsPost({
        category: input.category,
        urgency: input.urgency,
        headline: input.headline,
        body: input.body,
        institutionName:
          input.institutionName ||
          institutionProfile?.institutionName ||
          profile?.display_name ||
          "Official Institution",
        institutionType:
          input.institutionType || institutionProfile?.institutionType || "Organization / Brand",
      });
    },
    [institutionProfile, profile?.display_name]
  );

  const value = useMemo<InstitutionalNewsContextValue>(
    () => ({
      categories: INSTITUTION_NEWS_CATEGORIES,
      institutionProfile,
      loadingProfile,
      isDesignatedInstitution,
      activateInstitutionAccount,
      deactivateInstitutionAccount,
      followedCategories,
      loadingFollows,
      isFollowingCategory,
      toggleFollowCategory,
      setFollowedCategoriesBulk,
      homeCategoryFilter,
      setHomeCategoryFilter,
      encodeNewsPost,
      parseNewsPost: parseInstitutionalNewsPost,
      isNewsPost: isInstitutionalNewsPost,
    }),
    [
      institutionProfile,
      loadingProfile,
      isDesignatedInstitution,
      activateInstitutionAccount,
      deactivateInstitutionAccount,
      followedCategories,
      loadingFollows,
      isFollowingCategory,
      toggleFollowCategory,
      setFollowedCategoriesBulk,
      homeCategoryFilter,
      encodeNewsPost,
    ]
  );

  return (
    <InstitutionalNewsContext.Provider value={value}>
      {children}
    </InstitutionalNewsContext.Provider>
  );
}

const FALLBACK_CONTEXT: InstitutionalNewsContextValue = {
  categories: INSTITUTION_NEWS_CATEGORIES,
  institutionProfile: null,
  loadingProfile: false,
  isDesignatedInstitution: false,
  activateInstitutionAccount: async () => null,
  deactivateInstitutionAccount: async () => {},
  followedCategories: [],
  loadingFollows: false,
  isFollowingCategory: () => false,
  toggleFollowCategory: async () => false,
  setFollowedCategoriesBulk: async () => {},
  homeCategoryFilter: "none",
  setHomeCategoryFilter: () => {},
  encodeNewsPost: (input) =>
    encodeInstitutionalNewsPost({
      category: input.category,
      urgency: input.urgency,
      headline: input.headline,
      body: input.body,
      institutionName: input.institutionName || "Official Institution",
      institutionType: input.institutionType || "Organization / Brand",
    }),
  parseNewsPost: parseInstitutionalNewsPost,
  isNewsPost: isInstitutionalNewsPost,
};

export function useInstitutionalNews(): InstitutionalNewsContextValue {
  const ctx = useContext(InstitutionalNewsContext);
  return ctx ?? FALLBACK_CONTEXT;
}
