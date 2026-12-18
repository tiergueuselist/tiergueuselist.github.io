/* =========================================================
   CONFIGURATION DU BINGO 2027
   ---------------------------------------------------------
   Supabase > Project Settings > API :
     - SUPABASE_URL      : "Project URL"
     - SUPABASE_ANON_KEY : clé "anon public" (publique par conception)

   ⚠ Le MOT DE PASSE ADMIN n'est volontairement PAS ici : un fichier JS
   d'un site GitHub Pages est lisible par tout le monde. Il est stocké en
   base (voir le bloc "MOT DE PASSE ADMINISTRATEUR" dans supabase-bingo.sql).
   ========================================================= */
window.BINGO_CONFIG = {
    SUPABASE_URL: 'https://opdmwwmptfqrmexgmlrm.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_LFrTBsMEeFE_uwAPEHVAHg_aOGyDBNo',
    GOAL: 50 // objectif de points affiché à droite de la barre
};
