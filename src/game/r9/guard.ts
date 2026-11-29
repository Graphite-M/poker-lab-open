/*
 * Historical LEM table R9 cold-river guard, licensed by its owner under
 * Apache-2.0 on 2026-11-29. Changes: package-relative imports and optional
 * actual table size forwarded to Macro-R3; six-seat behavior remains the default.
 * See ./ATTRIBUTION.md and macro-r3/ATTRIBUTION.md.
 */
import {createLearner} from './macro-r3/learner';
import type {DecisionView,LoggedAction,PlayerAction} from '../engine';

export interface GuardedLearner {
  choose(view:DecisionView,targetSeat:number,nextSeat:number|null,base:PlayerAction,random:number):PlayerAction;
  finish(actions:ReadonlyArray<LoggedAction>,handIndex:number,learnerSeat:number,targetSeat:number,seatCount?:number):void;
  publicTrace():Record<string,unknown>|null;
  readStats():Record<string,unknown>;
}

export function createGuardedLearner():GuardedLearner {
  const inner=createLearner('r3');
  let observed=0,guarded=0,eligible=0,lastHand=-1;
  let pending:{to:number}|null=null;
  let publicDecision:Record<string,unknown>|null=null;
  return {
    choose(view:DecisionView,targetSeat:number,nextSeat:number|null,base:PlayerAction,random:number){
      const candidate=inner.choose(view,targetSeat,nextSeat,base,random);
      publicDecision=inner.publicTrace();
      if(view.street!=='river'||view.opponents!==1||nextSeat!==targetSeat||
          view.currentBet!==0||!view.legal.canCheck||!view.legal.canRaise)return candidate;
      const changing=base.type!==candidate.type||base.to!==candidate.to;
      const coldShove=observed===0&&candidate.type==='bet'&&
        candidate.to===view.streetBet+view.stack&&changing;
      eligible+=Number(observed===0&&changing);
      const chosen=coldShove?base:candidate;
      if(coldShove){
        guarded++;
        publicDecision={...publicDecision,selected:{...chosen},proposal:{...candidate},reason:'no observed heads-up river response to our bet',observed};
      }
      if(chosen.type==='bet'&&chosen.to!==undefined)pending={to:chosen.to};
      return chosen;
    },
    finish(actions:ReadonlyArray<LoggedAction>,handIndex:number,learnerSeat:number,targetSeat:number,seatCount=6){
      if(handIndex<=lastHand)return;
      const opportunity=pending;
      if(opportunity){
        const i=actions.findIndex(a=>a.street==='river'&&a.seat===learnerSeat&&a.type==='bet'&&a.to===opportunity.to);
        const answer=actions[i+1];
        if(i>=0&&answer?.street==='river'&&answer.seat===targetSeat&&['call','fold','raise'].includes(answer.type))observed++;
      }
      pending=null;lastHand=handIndex;
      inner.finish(actions,handIndex,learnerSeat,targetSeat,seatCount);
    },
    publicTrace(){return publicDecision;},
    readStats(){return {...inner.readStats(),observedRiverResponses:observed,coldChanges:eligible,coldShovesPrevented:guarded};}
  };
}
