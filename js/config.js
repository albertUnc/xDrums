// Public web configuration (none of these values are secrets: access is limited by the
// database rules in supabase.sql). Leave supabaseConfig empty to run fully local.
// Leave spotifyConfig.clientId empty to hide the Spotify features.
export const supabaseConfig = {
  url: 'https://vqsnlpunqonazuonldsy.supabase.co',
  anonKey: 'sb_publishable_yz38w9qNrhR5WZpYcgUE6g_HnGVDPV6',
};

export const spotifyConfig = {
  clientId: 'a3040da1877049f0b7626c2b4d71443a',
};
