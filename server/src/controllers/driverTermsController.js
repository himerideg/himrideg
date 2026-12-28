const User = require('../models/User');
// Matches the existing public HimRideG terms, not a new legal agreement.
const TERMS_VERSION = '2026-09-23';
function termsStatus(driverProfile = {}) {
  const recorded = driverProfile.termsAccepted === true && Boolean(driverProfile.termsAcceptedAt);
  return { version: TERMS_VERSION, accepted: recorded && driverProfile.termsVersion === TERMS_VERSION, acceptedAt: recorded ? driverProfile.termsAcceptedAt : null, acceptedVersion: driverProfile.termsVersion || null };
}
function validAcceptance(body) { return body?.accepted === true && body?.version === TERMS_VERSION; }
async function getTerms(req,res,next) {
  try {
    const driver=await User.findOne({_id:req.user._id, role:'driver', accountStatus:{$ne:'deleted'}}).select('driverProfile.termsAccepted driverProfile.termsAcceptedAt driverProfile.termsVersion').lean();
    if(!driver) return res.status(404).json({success:false,message:'Driver not found'});
    return res.json({success:true,data:termsStatus(driver.driverProfile)});
  } catch(error){next(error);}
}
async function acceptTerms(req,res,next){
  try {
    if(!validAcceptance(req.body)) return res.status(400).json({success:false,message:'Read and explicitly accept the current Terms of Use.'});
    const filter={_id:req.user._id,role:'driver',accountStatus:{$ne:'deleted'}};
    const driver=await User.findOneAndUpdate({...filter,$or:[{'driverProfile.termsAccepted':{$ne:true}},{'driverProfile.termsAcceptedAt':null},{'driverProfile.termsVersion':{$ne:TERMS_VERSION}}]},{$set:{'driverProfile.termsAccepted':true,'driverProfile.termsAcceptedAt':new Date(),'driverProfile.termsVersion':TERMS_VERSION}},{new:true}).select('driverProfile.termsAccepted driverProfile.termsAcceptedAt driverProfile.termsVersion').lean() || await User.findOne(filter).select('driverProfile.termsAccepted driverProfile.termsAcceptedAt driverProfile.termsVersion').lean();
    if(!driver) return res.status(404).json({success:false,message:'Driver not found'});
    return res.json({success:true,data:termsStatus(driver.driverProfile)});
  } catch(error){next(error);}
}
module.exports={getTerms,acceptTerms,termsStatus,validAcceptance,TERMS_VERSION};
