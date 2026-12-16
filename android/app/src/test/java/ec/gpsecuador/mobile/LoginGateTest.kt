package ec.gpsecuador.mobile

import org.junit.Assert.*
import org.junit.Test

class LoginGateTest {
    @Test fun duplicateLoginIsRejectedUntilFailedOrLoggedOut() {
        val gate = LoginGate()
        val attempt = gate.begin()!!
        assertNull(gate.begin())
        assertTrue(gate.complete(attempt, false))
        val retry = gate.begin()!!
        assertNotEquals(attempt, retry)
        assertTrue(gate.complete(retry, true))
        assertNull(gate.begin())
        gate.cancel()
        assertNotNull(gate.begin())
    }

    @Test fun lateLoginMustNotRestoreRevokedAccount() {
        val gate = LoginGate()
        val a = gate.begin()!!
        gate.cancel()
        val b = gate.begin()!!
        assertFalse(gate.complete(a, true))
        assertFalse(gate.complete(a, false))
        assertTrue(gate.complete(b, true))
        assertFalse(gate.complete(b, true))
    }

    @Test fun cancelledLoginWithoutNewAttemptCannotComplete() {
        val gate = LoginGate()
        val attempt = gate.begin()!!
        gate.cancel()
        assertFalse(gate.complete(attempt, true))
        assertNotNull(gate.begin())
    }
}
