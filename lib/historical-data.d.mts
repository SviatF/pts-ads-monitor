export const METHODOLOGY:string;
export function datesBetween(since:string,until:string):string[];
export type AccountDays={localDate:string;until:string;days:{date:string;leads:number;spend:number}[]};
export function aggregateDays(since:string,today:string,accounts:AccountDays[]):{date:string;leads:number;spendMicros:number;observed:number;closed:number}[];
export function cohortHash(accounts:{id:string;currency?:string|null;timezone_name?:string|null}[]):Promise<string>;
