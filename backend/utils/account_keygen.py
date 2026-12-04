import secrets
from argon2 import PasswordHasher
import argon2

ph = PasswordHasher()

def generate_key():
    airplane_words = [
        "fuselage","cockpit","wing","aileron","flap","slat","rudder","elevator","stabilizer","empennage","turbine","propeller","nacelle","pylon","landing","undercarriage","strut","brake","avionics","altimeter","airspeed","transponder","autopilot","yoke","throttle","pedals","runway","taxiway","tarmac","hangar","airfield","takeoff","climb","cruise","descent","approach","touchdown","thrust","lift","drag","gravity","stall","turbulence","airspace","payload",
    ]
    key = ""

    for i in range(12):
        if i == 11:
            key += str(secrets.randbelow(1024))
            continue

        sel = secrets.randbelow(44)
        word = airplane_words[sel]
        key += word + "-"

    return key



def verify_key(key, hash):
    try:
        ph.verify(hash, key)
    except argon2.exceptions.VerifyMismatchError:
        return False
    except argon2.exceptions.InvalidHashError:
        return False
    return True



def generate_and_hash_key():
    key = generate_key()
    hash = ph.hash(key)
    return [hash, key]
