import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { SpaceHeader } from "@/components/space/SpaceHeader";
import { LiveBroadcastView } from "@/components/space/LiveBroadcastView";
import { LiveWatchView } from "@/components/space/LiveWatchView";
import { GoLiveModal } from "@/components/space/GoLiveModal";
import { AudioRoomsView } from "@/components/space/AudioRoomsView";
import { CallsView } from "@/components/space/CallsView";
import { RecordingsView } from "@/components/space/RecordingsView";
import { ScheduleView } from "@/components/space/ScheduleView";
import { DiscoverView } from "@/components/space/DiscoverView";
import { AlumniSpaceView } from "@/components/space/AlumniSpaceView";
import { SpaceService } from "@/lib/space/spaceService";
import { useAuth } from "@/lib/auth";
import type { SpaceTab, LiveBroadcastSession } from "@/lib/space/types";

export default function SpacePage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get("tab") as SpaceTab) || "live";
  const targetSessionId = searchParams.get("session");

  const [activeTab, setActiveTab] = useState<SpaceTab>(initialTab);
  const [goLiveModalOpen, setGoLiveModalOpen] = useState(false);
  const [watchingSession, setWatchingSession] = useState<LiveBroadcastSession | null>(null);

  const [liveSessions, setLiveSessions] = useState<LiveBroadcastSession[]>(() =>
    SpaceService.getLiveSessions().filter((s) => s.status === "live" || s.status === "starting")
  );
  const [roomsCount, setRoomsCount] = useState<number>(() => SpaceService.getRooms().length);

  // Sync tab with URL
  const handleTabChange = (tab: SpaceTab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  useEffect(() => {
    const unsubLive = SpaceService.subscribeToLiveSessions((sessions) => {
      setLiveSessions(sessions.filter((s) => s.status === "live" || s.status === "starting"));
    });

    const unsubRooms = SpaceService.subscribeToRooms((rooms) => {
      setRoomsCount(rooms.length);
    });

    return () => {
      unsubLive();
      unsubRooms();
    };
  }, []);

  // Auto-open shared live link (?session=...) when present
  useEffect(() => {
    if (!targetSessionId || watchingSession) return;
    const match = liveSessions.find((s) => s.id === targetSessionId);
    if (!match) return;
    if (user && match.hostId === user.id) {
      setActiveTab("live");
    } else {
      setWatchingSession(match);
    }
  }, [targetSessionId, liveSessions, user, watchingSession]);

  return (
    <div className="dark space-cinema min-h-screen bg-[#070709] text-zinc-100 flex flex-col pb-20 md:pb-8">
      {/* Space Header */}
      <SpaceHeader
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onStartGoLive={() => setGoLiveModalOpen(true)}
        activeLiveCount={liveSessions.length}
        activeRoomsCount={roomsCount}
      />

      {/* Main Tab Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6">
        {activeTab === "live" && (
          <LiveBroadcastView
            onJoinAsViewer={(session) => {
              if (user && session.hostId === user.id) {
                // Host returns to broadcaster studio
                setActiveTab("live");
              } else {
                setWatchingSession(session);
              }
            }}
            onRequestGoLiveModal={() => setGoLiveModalOpen(true)}
          />
        )}

        {activeTab === "rooms" && <AudioRoomsView />}

        {activeTab === "calls" && <CallsView />}

        {activeTab === "recordings" && <RecordingsView />}

        {activeTab === "schedule" && <ScheduleView />}

        {activeTab === "discover" && (
          <DiscoverView
            onSelectTab={handleTabChange}
            onWatchLive={(broadcast) => {
              if (user && broadcast.hostId === user.id) {
                handleTabChange("live");
              } else {
                setWatchingSession(broadcast);
              }
            }}
          />
        )}

        {activeTab === "alumni" && <AlumniSpaceView />}
      </main>

      {/* Full-Screen Live Stream Viewer Modal */}
      {watchingSession && (
        <LiveWatchView
          session={watchingSession}
          onClose={() => setWatchingSession(null)}
        />
      )}

      {/* Broadcaster Go-Live Configuration Modal */}
      <GoLiveModal
        isOpen={goLiveModalOpen}
        onClose={() => setGoLiveModalOpen(false)}
        onConfirmGoLive={(_title, _category, _visibility) => {
          setGoLiveModalOpen(false);
          setActiveTab("live");
          // Let LiveBroadcastView handle hardware stream start
          window.dispatchEvent(
            new CustomEvent("flick:start-broadcast", {
              detail: { title: _title, category: _category, visibility: _visibility },
            })
          );
        }}
      />
    </div>
  );
}
