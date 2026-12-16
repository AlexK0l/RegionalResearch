// Compatibility with older administrative callers. No client or network access.
export function newSabyNameLookup(){throw Error("SABY_ONLY");}
export async function freshGirBoNames(){return {ok:false,reason:"SABY_ONLY"};}
