import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AnimatePresence } from "framer-motion";
import { AuthProvider, useAuth } from "@/lib/auth";
import { Toaster } from "@/components/ui/sonner";
import { AppShell } from "@/components/AppShell";
import { PageTransition } from "@/components/PageTransition";

const ExplorePage = lazy(() => import("@/pages/Explore"));
import HubPage from "@/pages/Hub";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
const PrivacyCenterPage = lazy(() => import("@/pages/PrivacyCenter"));
const BookmarksPage = lazy(() => import("@/pages/Bookmarks"));
const AdminModerationPage = lazy(() => import("@/pages/AdminModerationPage"));
const AnonymousPage = lazy(() => import("@/pages/Anonymous"));
const AboutCreatorPage = lazy(() => import("@/pages/AboutCreator"));
const CameraPage = lazy(() => import("@/pages/Camera"));
const MessagesPage = lazy(() => import("@/pages/Messages"));
const ThreadPage = lazy(() => import("@/pages/Thread"));
const GroupThreadPage = lazy(() => import("@/pages/GroupThread"));
const ProfilePage = lazy(() => import("@/pages/Profile"));
const StoryComposerPage = lazy(() => import("@/pages/StoryComposer"));
const ChallengesPage = lazy(() => import("@/pages/Challenges"));
const SpacePage = lazy(() => import("@/pages/Space"));
const FlickGamesPage = lazy(() => import("@/pages/FlickGames"));
const NewsWirePage = lazy(() => import("@/pages/NewsWire"));
const NewsReaderPage = lazy(() => import("@/pages/NewsReader"));
const UserProfilePage = lazy(() => import("@/pages/UserProfile"));
const VerificationPage = lazy(() => import("@/pages/Verification"));
const CreatorInsightsPage = lazy(() => import("@/pages/CreatorInsights"));
const PostDetailPage = lazy(() => import("@/pages/PostDetail"));
const OAuthConsentPage = lazy(() => import("@/pages/OAuthConsent"));
const MusicShellPage = lazy(() =>
  import("@/components/music/MusicShell").then((m) => ({ default: m.MusicShell })),
);
const MusicHomePage = lazy(() => import("@/pages/music/MusicHome"));
const MusicSearchPage = lazy(() => import("@/pages/music/MusicSearch"));
const MusicExplorePage = lazy(() => import("@/pages/music/MusicExplore"));
const MusicLibraryPage = lazy(() => import("@/pages/music/MusicLibrary"));
const MusicRoomsPage = lazy(() => import("@/pages/music/MusicRooms"));
const MusicArtistPage = lazy(() => import("@/pages/music/MusicArtist"));
const MusicTrackPage = lazy(() => import("@/pages/music/MusicTrack"));
const MusicPlaylistPage = lazy(() => import("@/pages/music/MusicPlaylist"));
const MusicDevComparePage = import.meta.env.DEV
  ? lazy(() => import("@/pages/music/MusicDevCompare"))
  : null;
import HomePage from "@/pages/Home";
import AuthPage from "@/pages/Auth";
import IntroPage from "@/pages/Intro";
import NotFound from "@/pages/NotFound";
import { ScrollToTop } from "@/components/ScrollToTop";

import { SystemLifeCycle } from "@/components/SystemLifeCycle";

import { Auth3DToastProvider } from "@/components/ui/Auth3DToast";
import { TenantProvider } from "@/lib/tenantContext";
import { InstitutionalNewsProvider } from "@/context/InstitutionalNewsProvider";
import { NotchNotification } from "@/components/notifications/NotchNotification";
import { InteractiveMorphToast } from "@/components/ui/InteractiveMorphToast";
import { DuelChallengeReceiver } from "@/components/duel/DuelChallengeReceiver";
import { NotificationSoundPrompt } from "@/components/notifications/NotificationSoundPrompt";
import { GlobalIncomingCallOverlay } from "@/components/chat/GlobalIncomingCallOverlay";
import { FullPageSkeleton } from "@/components/ui/flick-skeletons";
import { useThemeMode } from "@/lib/themeMode";
import { SeoManager } from "@/lib/seo";
import { LaunchScreen } from "@/components/LaunchScreen";

const queryClient = new QueryClient();

function Protected({ children }: { children: React.ReactNode }) {
  const { session, loading, sessionExpired } = useAuth();
  if (loading) {
    return <FullPageSkeleton />;
  }
  if (!session) {
    return <Navigate to={sessionExpired ? "/auth?reason=expired" : "/auth"} replace />;
  }
  return <>{children}</>;
}

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <RouteErrorBoundary resetKey={location.pathname}>
    <Suspense fallback={<FullPageSkeleton />}>
    <AnimatePresence mode="wait" initial={false}>
      <Routes location={location} key={location.pathname}>
        <Route
          path="/intro"
          element={
            <PageTransition>
              <IntroPage />
            </PageTransition>
          }
        />
        <Route
          path="/auth"
          element={
            <PageTransition>
              <AuthPage />
            </PageTransition>
          }
        />
        <Route path="/.lovable/oauth/consent" element={<OAuthConsentPage />} />
        <Route
          element={
            <Protected>
              <AppShell />
            </Protected>
          }
        >
          <Route
            path="/"
            element={
              <PageTransition>
                <HomePage />
              </PageTransition>
            }
          />
          <Route
            path="/camera"
            element={
              <PageTransition>
                <CameraPage />
              </PageTransition>
            }
          />
          <Route
            path="/stories/new"
            element={
              <PageTransition>
                <StoryComposerPage />
              </PageTransition>
            }
          />
          <Route
            path="/messages"
            element={
              <PageTransition>
                <MessagesPage />
              </PageTransition>
            }
          >
            <Route path="group/:groupId" element={<GroupThreadPage />} />
            <Route path=":userId" element={<ThreadPage />} />
          </Route>
          <Route
            path="/profile"
            element={
              <PageTransition>
                <ProfilePage />
              </PageTransition>
            }
          />
          <Route
            path="/verification"
            element={
              <PageTransition>
                <VerificationPage />
              </PageTransition>
            }
          />
          <Route
            path="/creator-insights"
            element={
              <PageTransition>
                <CreatorInsightsPage />
              </PageTransition>
            }
          />
          <Route path="/insights" element={<Navigate to="/creator-insights" replace />} />
          <Route
            path="/challenges"
            element={
              <PageTransition>
                <ChallengesPage />
              </PageTransition>
            }
          />
          <Route
            path="/hub"
            element={
              <PageTransition>
                <HubPage />
              </PageTransition>
            }
          />
          <Route
            path="/explore"
            element={
              <PageTransition>
                <ExplorePage />
              </PageTransition>
            }
          />
          <Route
            path="/settings/privacy"
            element={
              <PageTransition>
                <PrivacyCenterPage />
              </PageTransition>
            }
          />
          <Route path="/privacy" element={<Navigate to="/settings/privacy" replace />} />
          <Route
            path="/bookmarks"
            element={
              <PageTransition>
                <BookmarksPage />
              </PageTransition>
            }
          />
          <Route
            path="/admin/moderation"
            element={
              <PageTransition>
                <AdminModerationPage />
              </PageTransition>
            }
          />
          <Route path="/me" element={<Navigate to="/profile" replace />} />
          <Route
            path="/news"
            element={
              <PageTransition>
                <NewsWirePage />
              </PageTransition>
            }
          />
          <Route
            path="/news/read"
            element={
              <PageTransition>
                <NewsReaderPage />
              </PageTransition>
            }
          />
          <Route
            path="/u/:handle"
            element={
              <PageTransition>
                <UserProfilePage />
              </PageTransition>
            }
          />
          <Route
            path="/space"
            element={
              <PageTransition>
                <SpacePage />
              </PageTransition>
            }
          />
          <Route path="/world" element={<Navigate to="/explore" replace />} />
          <Route path="/class" element={<Navigate to="/explore" replace />} />
          <Route path="/class/:roomId" element={<Navigate to="/explore" replace />} />
          <Route path="/classes" element={<Navigate to="/explore" replace />} />
          <Route path="/live" element={<Navigate to="/space?tab=live" replace />} />
          <Route path="/go-live" element={<Navigate to="/space?tab=live" replace />} />
          <Route path="/rooms" element={<Navigate to="/space?tab=rooms" replace />} />
          <Route path="/calls" element={<Navigate to="/space?tab=calls" replace />} />
          <Route path="/prep" element={<Navigate to="/space?tab=prep" replace />} />
          <Route path="/fashion" element={<Navigate to="/space" replace />} />
          <Route path="/wallpapers" element={<Navigate to="/space" replace />} />
          <Route
            path="/games"
            element={
              <PageTransition>
                <FlickGamesPage />
              </PageTransition>
            }
          />
          <Route
            path="/anonymous"
            element={
              <PageTransition>
                <AnonymousPage />
              </PageTransition>
            }
          />
          <Route path="/anon" element={<Navigate to="/anonymous" replace />} />
          <Route
            path="/creator"
            element={
              <PageTransition>
                <AboutCreatorPage />
              </PageTransition>
            }
          />
          <Route path="/about" element={<Navigate to="/creator" replace />} />
          <Route path="/comics" element={<Navigate to="/wallpapers" replace />} />
          <Route path="/comics/:id" element={<Navigate to="/wallpapers" replace />} />
          <Route
            path="/post/:id"
            element={
              <PageTransition>
                <PostDetailPage />
              </PageTransition>
            }
          />
          <Route
            path="/flick/:id"
            element={
              <PageTransition>
                <PostDetailPage />
              </PageTransition>
            }
          />
        </Route>
        <Route
          path="/music"
          element={
            <Protected>
              <MusicShellPage />
            </Protected>
          }
        >
          <Route index element={<MusicHomePage />} />
          <Route path="search" element={<MusicSearchPage />} />
          <Route path="explore" element={<MusicExplorePage />} />
          <Route path="library" element={<MusicLibraryPage />} />
          <Route path="rooms" element={<MusicRoomsPage />} />
          <Route path="artist/:artistId" element={<MusicArtistPage />} />
          <Route path="track/:trackId" element={<MusicTrackPage />} />
          <Route path="playlist/:playlistId" element={<MusicPlaylistPage />} />
          {import.meta.env.DEV && MusicDevComparePage && (
            <Route path="dev-compare" element={<MusicDevComparePage />} />
          )}
        </Route>
        <Route
          path="*"
          element={
            <PageTransition>
              <NotFound />
            </PageTransition>
          }
        />
      </Routes>
    </AnimatePresence>
    </Suspense>
    </RouteErrorBoundary>
  );
}

export default function App() {
  const { mode } = useThemeMode();
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Auth3DToastProvider>
            <TenantProvider>
              <InstitutionalNewsProvider>
                <LaunchScreen />
                <SeoManager />
                <ScrollToTop />
                <SystemLifeCycle />
                <NotchNotification />
                <InteractiveMorphToast />
                <DuelChallengeReceiver />
                <NotificationSoundPrompt />
                <GlobalIncomingCallOverlay />
                <AnimatedRoutes />
                <Toaster theme={mode} />
              </InstitutionalNewsProvider>
            </TenantProvider>
          </Auth3DToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
