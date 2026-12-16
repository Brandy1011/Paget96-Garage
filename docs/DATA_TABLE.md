# What Garage reads, writes and calls

Built from each app's app.json by tools/data_table.js: the head unit grants an app only what is listed here.
Made again for every release with `node tools/data_table.js --out docs/DATA_TABLE.md`. The words in plain
language are in [DATA.md](DATA.md).

## Datalog

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| CommandControl | the warning chime (lib/sound.js): our audio source to the speakers |  | getListMainConnections, connect, disconnect |
| MediaPlayer | the warning chime (lib/sound.js): the car's media player for apps |  | playFile |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver, statusNewCurrentUnitsStatusExt |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| Vehicle2 | the car's speed | statusCarSpeed2 |  |
| KombiIF | the time the cluster shows, so times follow the car's own time zone (Time zone, Auto) | statusShowTimeDate |  |
| CDS | the engine speed and the temperatures the car sends, its shift recommendation | statusEngineSpeed2, statusEngineTemperature, statusGearIndicator |  |
| FES | engine torque for the dyno while the engine unit is not read, boost as the car's sport display shows it, how DSC stands (Drift) | statusActualValueTorque2, statusSwitchDriveDynamicSport2, statusDSCSwitchHMI, statusFESVehicleDynamicSwitchHMI |  |
| CDS2 | forward and sideways g, the yaw rate (how far the car is sideways) | statusLongitudinalAccelerationMassCenter, statusLateralAccelerationMassCenter, statusYawVelocityVehicle |  |
| AcceleratorPedal | the accelerator while the engine unit is not read | AngleAcceleratorPedal |  |
| SteeringAngle | the steering wheel's angle | ActualSteeringAngleDriver, actualSteeringAngleDriverNoCRC |  |
| Powertrain | the gear the cluster shows (a manual has no other), the four wheel speeds | dataDisplayGearboxSecure, ActualValueRPMWheel |  |
| DisplayDataServer | the gear the cluster shows on a manual G8x, when the value above has none | functionalLibraryData |  |
| VehicleInformation | the engaged gear (dyno pulls in one gear) | statusGearboxDrive, DataPowerTrain2 |  |
| EnvironmentalInformation | the outside temperature (mirror sensor) | ExteriorTemperature |  |
| BasicDataSet | gearbox oil temperature | basicDataSet |  |
| TPMS | tyre pressures and temperatures, and the car's own message for DSC and DTC, sent only by the buttons on the Drift page (stability.js) | statusTyreTemperature, statusTyrePressure, statusTargetTyrePressure | chassisControl |
| Positioning | where the car is, for the lap timer: used only while a session runs, kept in the car | currentLocation |  |
| VehicleCondition | the car parked and left: nothing is sent to it, so it can sleep | VehicleCondition, vehicleConditionNoCrc |  |
| InternalTasu | the head unit's diagnostic link: read only engine unit values (UDS 22, kit/readonly-diag.js), only while the screen shows |  | sendTasuRequest |

Writes or calls: CommandControl (getListMainConnections, connect, disconnect); MediaPlayer (playFile); TPMS (chassisControl); InternalTasu (sendTasuRequest).

## Electric

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| EnvironmentalInformation | the outside temperature, for the range | ExteriorTemperature |  |
| Vehicle2 | speed: distance, pace, driving or standing | statusCarSpeed2 |  |
| CDS | engine speed (a hybrid's engine on or off) and its oil and coolant temperature (cold starts) | statusEngineSpeed2, statusEngineTemperature |  |
| VehicleCondition | the car locked and left: nothing read, so it can sleep | VehicleCondition, vehicleConditionNoCrc |  |
| ClimateMaster | climate on or off, A/C | statusClimateSystemOn, statusAirCondAC |  |
| Climate2 | the blower | statusAirConditionDRStatus |  |
| Climate | seat heating levels | statusSeatHeatingDR, statusSeatHeatingPS |  |
| SteeringWheelClimate | steering wheel heating | heatingState |  |
| Efficiencytainment2 | the battery's temperature | statusBatteryTemperature |  |
| FES | the driving mode (Electric, Hybrid, Sport), and the car's own switch for it, used only for the two choices in Settings (modes.js) | statusFESVehicleDynamicSwitchHMI | fesVehicleDynamicSwitchHMI |
| MDrive | M Drive's engine setting (M cars), for the driving mode | controlDisplayMSystems |  |
| KombiIF | the fuel in the tank (refuels, fuel per drive) and the trip computer's average, for a hybrid, and the time the cluster shows (Time zone, Auto) | statusRangeTankStatus, statusBordcomputerAverage, statusShowTimeDate |  |
| InternalTasu | read-only requests to the battery unit |  | sendTasuRequest |

Writes or calls: FES (fesVehicleDynamicSwitchHMI); InternalTasu (sendTasuRequest).

## Exhaust

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| KombiIF | the time the cluster shows, so times follow the car's own time zone (Time zone, Auto) | statusShowTimeDate |  |
| CDS | the engine speed and the temperatures the car sends | statusEngineSpeed2, statusEngineTemperature |  |
| Vehicle2 | the car's speed | statusCarSpeed2 |  |
| Powertrain | the gear the cluster shows (a manual has no other) | dataDisplayGearboxSecure |  |
| DisplayDataServer | the gear the cluster shows on a manual G8x, when the value above has none | functionalLibraryData |  |
| VehicleInformation | the gear, for the gear rules | statusGearboxDrive, DataPowerTrain2 |  |
| FES | the drive mode, for the drive mode rules and the Sport tip | statusFESVehicleDynamicSwitchHMI |  |
| MDrive | M Drive's engine setting (M cars), for the same rules | controlDisplayMSystems |  |
| EnvironmentalInformation | the outside temperature at a cold start | ExteriorTemperature |  |
| VehicleCondition | the car parked and left: nothing is sent to it, so it can sleep | VehicleCondition, vehicleConditionNoCrc |  |
| InternalTasu | the engine unit: the flap's state and switching it |  | sendTasuRequest |

Writes or calls: InternalTasu (sendTasuRequest).

## Health

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver, statusNewCurrentUnitsStatusExt |  |
| FES | boost as the car's sport display shows it, for the Drive check when the engine unit's reads have none; the drive mode on the Charging page | statusSwitchDriveDynamicSport2, statusFESVehicleDynamicSwitchHMI |  |
| MDrive | M Drive's engine setting (M cars): the mode on the Charging page | controlDisplayMSystems |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| KombiIF | the time the cluster shows, so times follow the car's own time zone (Time zone, Auto), and the cluster's own list of messages | statusShowTimeDate, statusMenuCCMessage |  |
| CDS | the engine speed, the temperatures and the 12 V charge the car sends | statusEngineSpeed2, statusEngineTemperature, statusBattery2 |  |
| CDS2 | the forward g the car sends, for the Drive check (against the change of speed) | statusLongitudinalAccelerationMassCenter |  |
| Vehicle2 | the car's speed | statusCarSpeed2 |  |
| TPMS | tyre pressures and temperatures (cars with tyre pressure sensors) | statusTyrePressure, statusTyreTemperature |  |
| EnvironmentalInformation | the outside temperature, for the Drive check and the cold tyre readings | ExteriorTemperature |  |
| BasicDataSet | gearbox oil temperature, for the Drive check | basicDataSet |  |
| KombiInterface_2 | Check Control messages and the service list as the head unit has them | ccList, newCCMessage, cbsDataServiceList |  |
| CheckControlMaster | the Check Control messages on now (else from the cluster's own list) | basicList |  |
| Powertrain | the gear the cluster shows (a manual has no other), for the misfire log | dataDisplayGearboxSecure |  |
| VehicleInformation | the gear, for the misfire log | statusGearboxDrive |  |
| DisplayDataServer | the gear the cluster shows on a manual G8x, when the values above have none, for the misfire log | functionalLibraryData |  |
| VehicleCondition | the car parked and left: nothing is sent to it, so it can sleep | VehicleCondition, vehicleConditionNoCrc |  |
| InternalTasu | the car's control units: faults, service and live values |  | sendTasuRequest |

Writes or calls: InternalTasu (sendTasuRequest).

## HUD

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| KombiIF | the time the cluster shows, so the arrival time on the turn card follows the car's own clock | statusShowTimeDate |  |
| Vehicle | the car's day or night, for the Sunrise / sunset theme; the car's units, for the tyre pressure and temperature | statusDayNightChangeOver, statusNewCurrentUnitsStatusExt |  |
| InternalTasu | which engine the car has (read once) |  | sendTasuRequest |
| ConnectivityAggregator | a call ringing: the HUD picture gives way to BMW's call card until 2 s after it stops | aggregatedCallState |  |
| VehicleCondition | the car parked and left: nothing is sent to it, so it can sleep; the HUD picture comes down at switch-off and waits while the car starts | VehicleCondition, vehicleConditionNoCrc |  |
| FES | the drive mode (the ambient light's colour, the cluster picture only in Sport) and the engine's torque, for the cluster's six values | statusFESVehicleDynamicSwitchHMI, statusActualValueTorque2 |  |
| CDS2 | the car's g along and across, for the cluster's six values | statusLongitudinalAccelerationMassCenter, statusLateralAccelerationMassCenter |  |
| EnvironmentalInformation | the outside temperature (mirror sensor), for the cluster picture | ExteriorTemperature |  |
| TPMS | tyre pressures, temperatures and the car's own target, for the cluster's values; listened to only | statusTyrePressure, statusTyreTemperature, statusTargetTyrePressure |  |
| BasicDataSet | gearbox oil temperature, for the cluster's gearbox value; listened to only | basicDataSet |  |
| ComfortFunctionIuK | the ambient light's colour, for the app's colour | statusAmbientLightInteriorColour |  |
| CDS | the engine speed and the temperatures the car sends | statusEngineSpeed2, statusEngineTemperature |  |
| Vehicle2 | the car's speed | statusCarSpeed2 |  |
| Positioning | where the car is, for the speed limit sign only, and only while Speed limit is on: matched to a map pack in the car, kept in memory, never logged and never in a report | currentLocation |  |
| DisplayDataServer | the speed as the dashboard shows it (setting Speed) and the gear the cluster shows on a manual G8x; the car's own limit and cruise speed in it are only logged | functionalLibraryData |  |
| TrafficSignRecognition | the limit the car's camera read, only logged until a drive shows what the values mean | presentClassLimitSpeed, nextClassLimitSpeed, recognitionNoPassing |  |
| Powertrain | the gear the cluster shows (a manual has no other) | dataDisplayGearboxSecure |  |
| Light | which turn signal flashes and when each flash starts, for the HUD's turn arrows; listened to only | StatusFunctionsIndicators, StatusFunctionsIndicators2 |  |
| VehicleInformation | the gear and the selector: without it the gear is worked out from the engine speed and the speed | statusGearboxDrive, DataPowerTrain2 |  |
| Guidance | directions on the HUD (route state, BMW navigation's turns, lanes, the arrival time) | guidanceState, guidingProvider, conclusiveDart, currentLaneGuiding, nextIntersection, finalDestinationInfo |  |
| GuidanceEventList | directions on the HUD: the phone's turns (CarPlay, Android Auto) |  | queryContent |
| ProjectedModeGuiding | directions on the HUD: the phone's lanes | currentLaneGuiding |  |
| CarPlayManager | directions on the HUD: whether CarPlay is guiding | projectedGuidanceActive, projectedGuidanceMetadataAvailable |  |
| AndroidAutoProjectedManager | directions on the HUD: whether Android Auto is guiding | projectedGuidanceActive, projectedGuidanceMetadataAvailable |  |

Writes or calls: InternalTasu (sendTasuRequest); GuidanceEventList (queryContent).

## Lights

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver |  |
| Vehicle2 | the car's speed: sequences and flashes only while it stands still; the high beam stalk for Flashes from the stalk | statusCarSpeed2, statusLightStatus |  |
| VehicleCondition | the car locked and left: nothing is sent | VehicleCondition, vehicleConditionNoCrc |  |
| InternalTasu | the body controller: the ambient colour, the light functions |  | sendTasuRequest |
| FES | the drive mode: it can change the ambient light's colour | statusFESVehicleDynamicSwitchHMI |  |
| MDrive | M Drive's engine setting (M cars), for the colour of each drive mode | controlDisplayMSystems |  |
| ComfortFunctionIuK | the car's own Ambient light menu: which colour it is on, shown on the Ambient page; BMW colours only moves it to another of its own colours | statusAmbientLightInteriorColour | ambientLightInteriorColour |
| DoorsWindowsRoofMirrors | an open door: its lights blink red, the footwells the car's own | CentralLockingSystemAndPanelStatus |  |

Writes or calls: InternalTasu (sendTasuRequest); ComfortFunctionIuK (ambientLightInteriorColour).

## Road Conditions

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| FES | the drive mode: it can change the ambient light's colour | statusFESVehicleDynamicSwitchHMI |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| EnvironmentalInformation | the outside temperature, for the ice risk | ExteriorTemperature |  |
| Vehicle2 | speed: the side wind estimate counts from 80 km/h | statusCarSpeed2 |  |
| SteeringAngle | the steering corrections, for the side wind estimate | ActualSteeringAngleDriver, actualSteeringAngleDriverNoCRC |  |
| CDS2 | sideways acceleration: curves are left out, and the estimate on a car without the steering angle | statusLateralAccelerationMassCenter |  |
| Vehicle | the car's day or night | statusDayNightChangeOver |  |
| KombiIF | the time the cluster shows (Time zone, Auto) | statusShowTimeDate |  |

Only reads: no field written, no method called.

## Standby

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| FES | the drive mode: it can change the ambient light's colour | statusFESVehicleDynamicSwitchHMI |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| EnvironmentalInformation | the outside temperature and the ice warning | ExteriorTemperature |  |
| CDS | the 12 V battery's charge in % as the car sends it, and the engine speed for the valet log | statusBattery2, statusEngineSpeed2 |  |
| KombiIF | range, fuel in the tank and the odometer (Trips), the trip computer's average consumption, and the time the cluster shows (Time zone, Auto) | statusRangeTankStatus, statusBordcomputerAverage, statusShowTimeDate |  |
| Vehicle2 | speed, for this drive, today and the night clock | statusCarSpeed2 |  |
| Vehicle | the car's day or night, for the night colour | statusDayNightChangeOver |  |
| DoorsWindowsRoofMirrors | doors, and windows and the lock where the car sends them | CentralLockingSystemAndPanelStatus |  |
| Climate | seat heating levels | statusSeatHeatingDR, statusSeatHeatingPS |  |
| SteeringWheelClimate | steering wheel heating on or off; requestHeating only on a press of a favourite button with When Standby opens set (off by default) | heatingState | requestHeating |
| ClimateMaster | climate control and A/C on or off, the set temperature, and the wheel heating level; requestSteeringWheelHeating only on a press of a favourite button with When Standby opens set (off by default) | statusClimateSystemOn, statusAirCondAC, statusTemperature, statusSteeringWheelHeating, statusAvailableSteeringWheelHeating | requestSteeringWheelHeating |
| Climate2 | the blower level and the cabin temperature | statusAirConditionDRStatus, statusTemperatureInside |  |
| VehicleCondition | the car locked and left: no request to any unit, so it can sleep; the ignition off after a drive: the parking note card | VehicleCondition, vehicleConditionNoCrc |  |
| InternalTasu | one read-only request to the engine unit: the 12 V voltage, only while Clock or Glance is shown |  | sendTasuRequest |

Writes or calls: SteeringWheelClimate (requestHeating); ClimateMaster (requestSteeringWheelHeating); InternalTasu (sendTasuRequest).

## Video (in development)

| Interface | Why the app asks | Reads | Writes or calls |
| --- | --- | --- | --- |
| FES | the drive mode: it can change the ambient light's colour | statusFESVehicleDynamicSwitchHMI |  |
| ComfortFunctionIuK | the ambient light's colour, for the accent colour | statusAmbientLightInteriorColour |  |
| Vehicle2 | speed: the picture only while the car stands | statusCarSpeed2 |  |
| Vehicle | the car's day or night, for the Sunrise / sunset theme | statusDayNightChangeOver |  |
| KombiIF | the time the cluster shows (Time zone, Auto) | statusShowTimeDate |  |

Only reads: no field written, no method called.

## Every app

The kit adds these to every app, for the head unit to start, show and stop it. UserAccount
(the BMW account's name and ids) is among them; no Garage app's own code reads it.

| Interface | Fields | Methods | Broadcasts |
| --- | --- | --- | --- |
| PrivacySettings | allSettings | addOrUpdateSetting, setDynamicAvailable, setDynamicEnable |  |
| EntryPoint |  |  |  |
| EntryPointManager |  |  |  |
| EntryPoint2 |  |  |  |
| EntryPointManager2 |  |  |  |
| RemoteHmi |  |  |  |
| RemoteHmiApplication |  |  |  |
| RemoteHmi2 |  |  |  |
| RemoteHmiApplication2 |  |  |  |
| ResourceBundle |  |  |  |
| ResourceManager |  |  |  |
| StringBundle |  |  |  |
| ResourceBundle2 |  |  |  |
| ResourceManager2 |  |  |  |
| StringBundle2 |  |  |  |
| UseCaseContext |  |  |  |
| UseCaseInstance |  |  |  |
| UseCaseProvider |  |  |  |
| UseCaseRegistry | useCaseIds | getProvider | registryUpdate |
| Lifecycle | powerStateDetailed |  |  |
| SessionManager |  |  |  |
| UserAccount | firstName, gcid, id, name, type |  | requestUpdateConnectedDriveCredentials |
| AppBookmarks |  | registerBookmark |  |
| PrivateEntryPoint |  | registerEntryPoint, unregisterEntryPoint, setSelected, setAvailability |  |
| PrivateEntryPoint2 |  | genericMethod |  |
| WakeUpOnDemand |  | registerParticipant, unregisterParticipant |  |
| WodControl |  | offerService, stopOfferingService |  |
| OAPController |  |  |  |
| Provisioning |  | getValueJSON, setFilterForProvisioningData | provisioningDataJSON |
| Vehicle | statusNewCurrentUnitsStatusExt |  |  |
| EnvironmentalInformation | UnitBN2020 |  |  |
| Consumer |  | LifecycleRequestComplete, RegisterShutdownClient, UnRegisterShutdownClient | ShutdownEvents, SessionStateChanged |
