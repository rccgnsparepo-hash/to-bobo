export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_deletion_requests: {
        Row: {
          requested_at: string
          scheduled_deletion_at: string
          status: string
          user_id: string
        }
        Insert: {
          requested_at?: string
          scheduled_deletion_at: string
          status?: string
          user_id: string
        }
        Update: {
          requested_at?: string
          scheduled_deletion_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: []
      }
      bookmark_folders: {
        Row: {
          color: string
          created_at: string
          id: string
          name: string
          user_id: string
        }
        Insert: {
          color?: string
          created_at?: string
          id?: string
          name: string
          user_id: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      bookmarks: {
        Row: {
          created_at: string
          folder_id: string | null
          id: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          folder_id?: string | null
          id?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          folder_id?: string | null
          id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: []
      }
      campus_academic_users: {
        Row: {
          academic_level: number | null
          courses_taught: string[] | null
          created_at: string
          department: string
          full_name: string
          id: string
          matric_no: string | null
          role: string
          staff_id: string | null
          teacher_verified: boolean
          user_id: string | null
        }
        Insert: {
          academic_level?: number | null
          courses_taught?: string[] | null
          created_at?: string
          department: string
          full_name: string
          id: string
          matric_no?: string | null
          role: string
          staff_id?: string | null
          teacher_verified?: boolean
          user_id?: string | null
        }
        Update: {
          academic_level?: number | null
          courses_taught?: string[] | null
          created_at?: string
          department?: string
          full_name?: string
          id?: string
          matric_no?: string | null
          role?: string
          staff_id?: string | null
          teacher_verified?: boolean
          user_id?: string | null
        }
        Relationships: []
      }
      challenge_submissions: {
        Row: {
          challenge_id: string
          created_at: string
          id: string
          post_id: string
          user_id: string
        }
        Insert: {
          challenge_id: string
          created_at?: string
          id?: string
          post_id: string
          user_id: string
        }
        Update: {
          challenge_id?: string
          created_at?: string
          id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: []
      }
      chat_settings: {
        Row: {
          bg_url: string | null
          disappearing_seconds: number | null
          font_family: string
          font_scale: number
          owner_id: string
          peer_id: string
          theme: string
          updated_at: string
        }
        Insert: {
          bg_url?: string | null
          disappearing_seconds?: number | null
          font_family?: string
          font_scale?: number
          owner_id: string
          peer_id: string
          theme?: string
          updated_at?: string
        }
        Update: {
          bg_url?: string | null
          disappearing_seconds?: number | null
          font_family?: string
          font_scale?: number
          owner_id?: string
          peer_id?: string
          theme?: string
          updated_at?: string
        }
        Relationships: []
      }
      class_rooms: {
        Row: {
          academic_level: number | null
          course_code: string | null
          created_at: string
          current_slide_index: number
          department: string | null
          id: string
          is_live: boolean
          join_code: string
          lecturer_avatar: string | null
          lecturer_id: string
          lecturer_name: string
          lecturer_notes: string
          notes_downloadable: boolean
          recording_enabled: boolean
          slides_data: Json
          slides_downloadable: boolean
          title: string
          total_slides: number
          updated_at: string
        }
        Insert: {
          academic_level?: number | null
          course_code?: string | null
          created_at?: string
          current_slide_index?: number
          department?: string | null
          id?: string
          is_live?: boolean
          join_code: string
          lecturer_avatar?: string | null
          lecturer_id: string
          lecturer_name: string
          lecturer_notes?: string
          notes_downloadable?: boolean
          recording_enabled?: boolean
          slides_data?: Json
          slides_downloadable?: boolean
          title: string
          total_slides?: number
          updated_at?: string
        }
        Update: {
          academic_level?: number | null
          course_code?: string | null
          created_at?: string
          current_slide_index?: number
          department?: string | null
          id?: string
          is_live?: boolean
          join_code?: string
          lecturer_avatar?: string | null
          lecturer_id?: string
          lecturer_name?: string
          lecturer_notes?: string
          notes_downloadable?: boolean
          recording_enabled?: boolean
          slides_data?: Json
          slides_downloadable?: boolean
          title?: string
          total_slides?: number
          updated_at?: string
        }
        Relationships: []
      }
      close_friends: {
        Row: {
          created_at: string
          friend_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          friend_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          friend_id?: string
          user_id?: string
        }
        Relationships: []
      }
      comics: {
        Row: {
          author: string | null
          cover_url: string
          created_at: string
          description: string | null
          id: string
          pages: string[]
          title: string
        }
        Insert: {
          author?: string | null
          cover_url: string
          created_at?: string
          description?: string | null
          id?: string
          pages?: string[]
          title: string
        }
        Update: {
          author?: string | null
          cover_url?: string
          created_at?: string
          description?: string | null
          id?: string
          pages?: string[]
          title?: string
        }
        Relationships: []
      }
      comments: {
        Row: {
          author_id: string
          content: string
          created_at: string
          id: string
          post_id: string
        }
        Insert: {
          author_id: string
          content: string
          created_at?: string
          id?: string
          post_id: string
        }
        Update: {
          author_id?: string
          content?: string
          created_at?: string
          id?: string
          post_id?: string
        }
        Relationships: []
      }
      daily_challenges: {
        Row: {
          created_at: string
          for_date: string
          id: string
          prompt: string
          title: string
        }
        Insert: {
          created_at?: string
          for_date: string
          id?: string
          prompt: string
          title: string
        }
        Update: {
          created_at?: string
          for_date?: string
          id?: string
          prompt?: string
          title?: string
        }
        Relationships: []
      }
      likes: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          content: string | null
          created_at: string
          deleted_for_everyone_at: string | null
          deleted_for_everyone_by: string | null
          delivered_at: string | null
          edited_at: string | null
          expires_at: string | null
          id: string
          media_type: string | null
          media_url: string | null
          read_at: string | null
          recipient_id: string
          reply_snippet: string | null
          reply_to_id: string | null
          sender_id: string
        }
        Insert: {
          content?: string | null
          created_at?: string
          deleted_for_everyone_at?: string | null
          deleted_for_everyone_by?: string | null
          delivered_at?: string | null
          edited_at?: string | null
          expires_at?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
          read_at?: string | null
          recipient_id: string
          reply_snippet?: string | null
          reply_to_id?: string | null
          sender_id: string
        }
        Update: {
          content?: string | null
          created_at?: string
          deleted_for_everyone_at?: string | null
          deleted_for_everyone_by?: string | null
          delivered_at?: string | null
          edited_at?: string | null
          expires_at?: string | null
          id?: string
          media_type?: string | null
          media_url?: string | null
          read_at?: string | null
          recipient_id?: string
          reply_snippet?: string | null
          reply_to_id?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      moderation_appeals: {
        Row: {
          created_at: string
          explanation: string
          id: string
          report_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          explanation: string
          id?: string
          report_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          explanation?: string
          id?: string
          report_id?: string
          user_id?: string
        }
        Relationships: []
      }
      moderation_reports: {
        Row: {
          created_at: string
          id: string
          note: string | null
          reason: string
          reporter_id: string
          resolution_action: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          target_id: string
          target_type: string
        }
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          reason: string
          reporter_id: string
          resolution_action?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          target_id: string
          target_type: string
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          reason?: string
          reporter_id?: string
          resolution_action?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          target_id?: string
          target_type?: string
        }
        Relationships: []
      }
      muted_chats: {
        Row: {
          created_at: string
          owner_id: string
          peer_id: string
        }
        Insert: {
          created_at?: string
          owner_id: string
          peer_id: string
        }
        Update: {
          created_at?: string
          owner_id?: string
          peer_id?: string
        }
        Relationships: []
      }
      muted_keywords: {
        Row: {
          created_at: string
          keyword: string
          user_id: string
        }
        Insert: {
          created_at?: string
          keyword: string
          user_id: string
        }
        Update: {
          created_at?: string
          keyword?: string
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          actor_id: string | null
          body: string | null
          created_at: string
          data: Json
          id: string
          kind: string
          read_at: string | null
          title: string
          url: string | null
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          data?: Json
          id?: string
          kind: string
          read_at?: string | null
          title: string
          url?: string | null
          user_id: string
        }
        Update: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          data?: Json
          id?: string
          kind?: string
          read_at?: string | null
          title?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      posts: {
        Row: {
          author_id: string
          content: string
          created_at: string
          id: string
          image_url: string | null
          media_type: string
          media_url: string | null
        }
        Insert: {
          author_id: string
          content: string
          created_at?: string
          id?: string
          image_url?: string | null
          media_type?: string
          media_url?: string | null
        }
        Update: {
          author_id?: string
          content?: string
          created_at?: string
          id?: string
          image_url?: string | null
          media_type?: string
          media_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "posts_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      privacy_settings: {
        Row: {
          appear_in_search: boolean
          content_visibility: "public" | "followers" | "close_friends"
          disappearing_chat_default: "off" | "24h" | "7d" | "30d"
          dm_permission: "everyone" | "following" | "none"
          is_private: boolean
          read_receipts: boolean
          show_chat_presence: boolean
          typing_indicators: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          appear_in_search?: boolean
          content_visibility?: "public" | "followers" | "close_friends"
          disappearing_chat_default?: "off" | "24h" | "7d" | "30d"
          dm_permission?: "everyone" | "following" | "none"
          is_private?: boolean
          read_receipts?: boolean
          show_chat_presence?: boolean
          typing_indicators?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          appear_in_search?: boolean
          content_visibility?: "public" | "followers" | "close_friends"
          disappearing_chat_default?: "off" | "24h" | "7d" | "30d"
          dm_permission?: "everyone" | "following" | "none"
          is_private?: boolean
          read_receipts?: boolean
          show_chat_presence?: boolean
          typing_indicators?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string
          handle: string
          id: string
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name: string
          handle: string
          id: string
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          handle?: string
          id?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          last_seen_at: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          last_seen_at?: string
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          last_seen_at?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      reactions: {
        Row: {
          created_at: string
          emoji: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          emoji: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          post_id?: string
          user_id?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          created_at: string
          id: string
          reason: string | null
          reporter_id: string
          target_kind: string
          target_user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          reason?: string | null
          reporter_id: string
          target_kind: string
          target_user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          reason?: string | null
          reporter_id?: string
          target_kind?: string
          target_user_id?: string | null
        }
        Relationships: []
      }
      reshares: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: []
      }
      saved_posts: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: []
      }
      stories: {
        Row: {
          author_id: string
          caption: string | null
          created_at: string
          expires_at: string
          id: string
          image_url: string
          media_type: string
        }
        Insert: {
          author_id: string
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          image_url: string
          media_type?: string
        }
        Update: {
          author_id?: string
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          image_url?: string
          media_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "stories_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      story_tags: {
        Row: {
          story_id: string
          user_id: string
        }
        Insert: {
          story_id: string
          user_id: string
        }
        Update: {
          story_id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: []
      }
      user_mutes: {
        Row: {
          created_at: string
          muted_user_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          muted_user_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          muted_user_id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          is_premium: boolean
          premium_since: string | null
          theme: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          is_premium?: boolean
          premium_since?: string | null
          theme?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          is_premium?: boolean
          premium_since?: string | null
          theme?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
